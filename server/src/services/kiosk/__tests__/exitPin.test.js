const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { getKioskStore } = require("../index");
const { validatePinFormat } = require("../exitPin");
const { PIN_MAX_FAILS, PIN_FAIL_WINDOW_MS } = require("../constants");

async function world() {
  const api = await startApp();
  const s = await api.shop("Pin Shop");
  const kiosk = await api.startKiosk(s.m, s.store._id, "Door");
  return { api, ...s, kiosk, kt: kiosk.token, kid: kiosk.kiosk._id };
}
const PIN = "482915";
const exit = (api, kt, pin) => api.post("/api/kiosk/exit", { pin }, { token: kt });

test("staff PIN: there is no default; with none set the kiosk can only be stopped by a staff sign-in", async (t) => {
  const { api, m, kt, kid } = await world();
  t.after(() => api.close());
  const ctx = await api.get("/api/kiosk/context", { token: kt });
  assert.equal(ctx.data.exitPinSet, false);
  for (const pin of ["", "0000", "123456", "000000", "111111", "password", undefined]) {
    const r = await exit(api, kt, pin);
    assert.ok([400, 409].includes(r.status), `pin ${pin} must not work (got ${r.status})`);
  }
  assert.equal((await exit(api, kt, "482915")).status, 409, "even a plausible PIN fails while none is provisioned");
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200);
  // the staff-authenticated re-auth path always works
  assert.equal((await api.del(`/api/kiosk/staff/sessions/${kid}`, { token: m.token })).status, 200);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 401);
});

test("staff PIN: only the owner sets it; format and weak values are refused; only a scrypt hash is stored", async (t) => {
  const { api, m, kt } = await world();
  t.after(() => api.close());
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: PIN })).status, 401);
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: kt })).status, 401, "a kiosk token cannot set it");
  const customer = await api.registerCustomer();
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: customer.token })).status, 403);

  // a staff member (not the owner) cannot set, remove or unlock
  const staffEmail = `staff-${Math.random().toString(36).slice(2, 6)}@example.test`;
  const made = await api.post("/api/merchant/staff", { name: "Sam", email: staffEmail, password: "correct horse 9" }, { token: m.token });
  assert.equal(made.status, 201);
  {
    const login = await api.post("/api/auth/login", { email: staffEmail, password: "correct horse 9" });
    assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: login.data.token })).status, 403);
    assert.equal((await api.del("/api/kiosk/staff/exit-pin", { token: login.data.token })).status, 403);
    assert.equal((await api.get("/api/kiosk/staff/exit-pin", { token: login.data.token })).status, 200, "staff may read whether one is set");
  }

  for (const bad of ["12345", "12345678901", "abcdef", "12 456", "000000", "123456", "999999", "", null, 482915]) {
    assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: bad }, { token: m.token })).status, 400, `rejects ${JSON.stringify(bad)}`);
  }
  assert.equal(validatePinFormat("482915"), "482915");

  const ok = await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.configured, true);
  assert.equal(JSON.stringify(ok.data).includes(PIN), false);
  const status = await api.get("/api/kiosk/staff/exit-pin", { token: m.token });
  assert.deepEqual(Object.keys(status.data).sort(), ["configured", "updatedAt"]);

  const rec = await getKioskStore(api.ctx).getExitPin(m.user.merchantId); // public read: same on the memory and Mongo stores
  assert.match(rec.hash, /^scrypt\$/);
  assert.equal(JSON.stringify(rec).includes(PIN), false, "the PIN is never stored");
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).data.exitPinSet, true);
});

test("staff PIN: the right PIN ends the kiosk and kills its token; a wrong one reports attempts left", async (t) => {
  const { api, m, kt } = await world();
  t.after(() => api.close());
  await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token });
  const wrong = await exit(api, kt, "111222");
  assert.equal(wrong.status, 401);
  assert.equal(wrong.error.code, "exit_pin_invalid");
  assert.equal(wrong.error.details.attemptsLeft, PIN_MAX_FAILS - 1);
  assert.equal((await exit(api, kt, "12ab56")).status, 401);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200, "wrong tries do not end it");
  assert.equal((await exit(api, kt, PIN)).status, 200);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 401);
  assert.equal((await exit(api, kt, PIN)).status, 401, "a finished kiosk cannot exit again");
});

test("staff PIN lockout: 5 wrong tries lock it (even the right PIN is refused) until the owner unlocks", async (t) => {
  const { api, m, kt, kid } = await world();
  t.after(() => api.close());
  await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token });
  let last;
  for (let i = 0; i < PIN_MAX_FAILS; i += 1) last = await exit(api, kt, `10000${i}`.slice(-6));
  assert.equal(last.status, 423);
  assert.equal(last.error.code, "exit_pin_locked");
  assert.equal((await exit(api, kt, PIN)).status, 423, "no oracle while locked");
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200);
  const list = await api.get("/api/kiosk/staff/sessions", { token: m.token });
  assert.equal(list.data.items[0].pinLocked, true);

  // a staff sign-in still works while the PIN is locked
  // (checked at the end, on a second kiosk, so this one can show the owner unlock)
  assert.equal((await api.post(`/api/kiosk/staff/sessions/${kid}/unlock`, {}, { token: m.token })).status, 200);
  assert.equal((await api.get("/api/kiosk/staff/sessions", { token: m.token })).data.items[0].pinLocked, false);
  assert.equal((await exit(api, kt, PIN)).status, 200);
});

test("staff PIN lockout: an owner reset lifts it; staff sign-in works while locked; other kiosks and merchants are unaffected", async (t) => {
  const { api, m, store, kt } = await world();
  t.after(() => api.close());
  await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token });
  const second = await api.startKiosk(m, store._id, "Second");
  const other = await api.shop("Other Shop");
  await api.put("/api/kiosk/staff/exit-pin", { pin: "739104" }, { token: other.m.token });
  const otherKiosk = await api.startKiosk(other.m, other.store._id);

  for (let i = 0; i < PIN_MAX_FAILS; i += 1) await exit(api, kt, "555123");
  assert.equal((await exit(api, kt, PIN)).status, 423);
  // second kiosk of the same merchant is separate
  assert.equal((await exit(api, second.token, "555123")).status, 401);
  // another merchant's PIN never works here, and its kiosk uses its own PIN
  assert.equal((await exit(api, kt, "739104")).status, 423);
  assert.equal((await exit(api, second.token, "739104")).status, 401);
  assert.equal((await exit(api, otherKiosk.token, PIN)).status, 401);

  // the owner resetting the PIN is the re-authentication that clears the lock
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: "906231" }, { token: m.token })).status, 200);
  assert.equal((await exit(api, kt, PIN)).status, 401, "the old PIN no longer works");
  assert.equal((await exit(api, kt, "906231")).status, 200);

  // staff sign-in ends a locked kiosk without any PIN
  for (let i = 0; i < PIN_MAX_FAILS; i += 1) await exit(api, second.token, "555123");
  assert.equal((await exit(api, second.token, "906231")).status, 423);
  assert.equal((await api.del(`/api/kiosk/staff/sessions/${second.kiosk._id}`, { token: m.token })).status, 200);
});

test("staff PIN lockout: failures older than the window do not add up; removing the PIN falls back to staff sign-in", async (t) => {
  const { api, m, kt } = await world();
  t.after(() => api.close());
  await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token });
  for (let i = 0; i < PIN_MAX_FAILS - 1; i += 1) assert.equal((await exit(api, kt, "777123")).status, 401);
  api.clock.t += PIN_FAIL_WINDOW_MS + 1000;
  const fresh = await exit(api, kt, "777123");
  assert.equal(fresh.status, 401, "the window restarted: not locked");
  assert.equal(fresh.error.details.attemptsLeft, PIN_MAX_FAILS - 1);

  assert.equal((await api.del("/api/kiosk/staff/exit-pin", { token: m.token })).status, 200);
  assert.equal((await exit(api, kt, PIN)).status, 409);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).data.exitPinSet, false);
});

test("staff PIN: a merchant cannot unlock another merchant's kiosk", async (t) => {
  const { api, kid } = await world();
  t.after(() => api.close());
  const other = await api.registerMerchant("Rival");
  assert.equal((await api.post(`/api/kiosk/staff/sessions/${kid}/unlock`, {}, { token: other.token })).status, 404);
});

test("staff PIN lockout: a parallel burst of wrong PINs evaluates at most PIN_MAX_FAILS of them", async (t) => {
  const { api, m, kt, kid } = await world();
  t.after(() => api.close());
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: PIN }, { token: m.token })).status, 200);
  const kstore = getKioskStore(api.ctx);
  const realGet = kstore.getExitPin;
  let evaluated = 0; // getExitPin is only reached by a try that was not refused as locked, i.e. one that is actually checked
  kstore.getExitPin = async (...a) => { evaluated += 1; return realGet.apply(kstore, a); };
  t.after(() => { kstore.getExitPin = realGet; });
  const burst = await Promise.all(Array.from({ length: 16 }, (_, i) => exit(api, kt, `10293${i % 10}`)));
  assert.ok(evaluated <= PIN_MAX_FAILS, `at most ${PIN_MAX_FAILS} tries evaluated, got ${evaluated}`);
  const statuses = burst.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 401).length, PIN_MAX_FAILS - 1, "only the tries before the lock are evaluated as wrong PINs");
  assert.equal(statuses.filter((s) => s === 423).length, 16 - (PIN_MAX_FAILS - 1), "the 5th locks it; every other parallel try sees the lock unchecked");
  const k = await getKioskStore(api.ctx).getKiosk(kid);
  assert.equal(k.pinFailCount, PIN_MAX_FAILS, "exactly PIN_MAX_FAILS failures were recorded");
  assert.ok(k.pinLockedAt);
  assert.equal((await exit(api, kt, PIN)).status, 423, "the right PIN is refused while locked");
});
