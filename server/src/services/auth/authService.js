const { E } = require("../commerce/errors");
const { str, oneOf, isPlainObject, EMAIL_RE } = require("../commerce/validate");
const { newId } = require("../commerce/util");
const { hashPassword, verifyPassword } = require("./passwords");

let dummyHash = null;

function userView(u) {
  const out = { id: String(u._id), _id: String(u._id), name: u.name, email: u.email, role: u.role, demo: Boolean(u.demo) };
  if (u.merchantId) out.merchantId = String(u.merchantId);
  return out;
}

function parsePassword(v) {
  if (typeof v !== "string") throw E.badRequest("password is required.");
  if (v.length < 8) throw E.badRequest("password must be at least 8 characters.");
  if (v.length > 128) throw E.badRequest("password must be at most 128 characters.");
  if (!v.trim()) throw E.badRequest("password cannot be only spaces.");
  return v;
}

function parseEmail(v) {
  const email = str(v, { name: "email", max: 254, required: true, lower: true });
  if (!EMAIL_RE.test(email)) throw E.badRequest("email is not valid.");
  return email;
}

function createAuthService({ repo, tokens, now = () => new Date() }) {
  const tokenFor = (u) => tokens.issue({ sub: u._id, role: u.role, merchantId: u.merchantId });

  /** Create a user row; maps a duplicate email to a 409. */
  async function createUserRow(doc) {
    try {
      return await repo.createUser(doc);
    } catch (err) {
      if (err.code === "duplicate") throw E.conflict("email_taken", "An account with this email already exists.");
      throw err;
    }
  }

  return {
    async register(body) {
      if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
      const name = str(body.name, { name: "name", max: 120, required: true });
      const email = parseEmail(body.email);
      const password = parsePassword(body.password);
      const accountType = oneOf(body.accountType === undefined ? "customer" : body.accountType, ["customer", "merchant"], { name: "accountType" });
      const businessName = accountType === "merchant" ? str(body.businessName, { name: "businessName", min: 2, max: 120, required: true }) : undefined;

      const passwordHash = await hashPassword(password);
      if (accountType === "customer") {
        const user = await createUserRow({ name, email, passwordHash, role: "customer" });
        return { token: tokenFor(user), user: userView(user) };
      }
      const merchantId = newId();
      const user = await createUserRow({ name, email, passwordHash, role: "merchant_owner", merchantId });
      let merchantCreated = false;
      try {
        await repo.createMerchant({ _id: merchantId, name: businessName, ownerUserId: user._id });
        merchantCreated = true;
        await repo.createStaff({ merchantId, userId: user._id, role: "owner" });
      } catch (err) {
        // Roll back everything this call wrote, newest first, so no orphan merchant or membership outlives the user.
        // Each step is best effort: a failing compensation is logged and must not hide the original error.
        const undo = async (label, fn) => {
          try {
            await fn();
          } catch (undoErr) {
            console.error(`[auth] Registration rollback could not remove the ${label}: ${undoErr.message}`);
          }
        };
        if (merchantCreated && typeof repo.deleteStaff === "function") await undo("staff membership", () => repo.deleteStaff(merchantId, user._id));
        if (merchantCreated && typeof repo.deleteMerchant === "function") await undo("merchant", () => repo.deleteMerchant(merchantId));
        await undo("user", () => repo.deleteUser(user._id));
        throw err;
      }
      return { token: tokenFor(user), user: userView(user) };
    },

    async login(body) {
      if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!email || !password || email.length > 254 || password.length > 128) throw E.badRequest("email and password are required.");
      const user = await repo.getUserByEmail(email);
      let valid;
      if (user) {
        valid = await verifyPassword(password, user.passwordHash);
      } else {
        dummyHash = dummyHash || (await hashPassword("dummy-password-for-timing"));
        await verifyPassword(password, dummyHash); // keep timing similar for unknown emails
        valid = false;
      }
      if (!valid || user.active === false) throw E.unauthorized("Incorrect email or password.", "invalid_credentials");
      return { token: tokenFor(user), user: userView(user) };
    },

    async me(auth) {
      const out = { user: userView(auth.user) };
      if (auth.merchantId) {
        const m = await repo.getMerchant(auth.merchantId);
        if (m) out.merchant = { _id: m._id, name: m.name, demo: Boolean(m.demo) };
      }
      return out;
    },
  };
}

module.exports = { createAuthService, userView, parsePassword, parseEmail };
