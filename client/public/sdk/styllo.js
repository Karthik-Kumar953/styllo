/*! Styllo JS SDK v1. No dependencies. Use a PUBLISHABLE key (pk_...) only, never a secret key.
 *  Customer photos never touch the SDK or the API: the hosted Mirror handles camera and consent itself.
 *  Docs: /developers/docs   Demo: /sdk/demo-store.html */
(function (root, factory) {
  if (typeof define === "function" && define.amd) define([], factory);
  else if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Styllo = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "1.0.0";
  var script = typeof document !== "undefined" && document.currentScript;
  var scriptOrigin = "";
  try {
    scriptOrigin = script && script.src ? new URL(script.src).origin : "";
  } catch (e) {}

  var cfg = null;
  var handlers = {};
  var modal = null;

  function emit(name, data) {
    (handlers[name] || []).slice().forEach(function (fn) {
      try {
        fn(data);
      } catch (e) {
        if (typeof console !== "undefined") console.error("[Styllo] handler error", e);
      }
    });
  }

  function on(name, fn) {
    if (typeof fn !== "function") throw new TypeError("Styllo.on needs a function");
    (handlers[name] = handlers[name] || []).push(fn);
    return function off() {
      handlers[name] = (handlers[name] || []).filter(function (f) {
        return f !== fn;
      });
    };
  }

  function fail(code, message, extra) {
    var err = new Error(message);
    err.code = code;
    if (extra) for (var k in extra) err[k] = extra[k];
    emit("error", { code: code, message: message });
    return err;
  }

  function init(options) {
    options = options || {};
    var key = options.publishableKey;
    if (typeof key !== "string" || key.indexOf("pk_") !== 0) {
      throw fail("invalid_key", "Styllo.init needs a publishableKey (pk_...). Never use a secret key in the browser.");
    }
    var base = String(options.apiBase || scriptOrigin || (typeof location !== "undefined" ? location.origin : "")).replace(/\/+$/, "");
    if (!base) throw fail("invalid_config", "Styllo.init needs an apiBase.");
    cfg = { key: key, apiBase: base, mirrorBase: String(options.mirrorBase || "").replace(/\/+$/, ""), mode: options.mode === "tab" ? "tab" : "modal" };
    emit("ready", { apiBase: base, mode: cfg.mode });
    return api;
  }

  function createSession(opts) {
    var body = { productId: String(opts.productId) };
    if (opts.variantId != null) body.variantId = String(opts.variantId);
    if (opts.product) body.product = opts.product;
    return fetch(cfg.apiBase + "/api/v1/tryon-sessions", {
      method: "POST",
      headers: { Authorization: "Bearer " + cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().then(
        function (json) {
          if (res.ok && json && json.success) return json.data;
          var e = (json && json.error) || {};
          throw fail(e.code || "http_" + res.status, e.message || "Request failed (HTTP " + res.status + ").", { status: res.status });
        },
        function () {
          throw fail("bad_response", "Unexpected response from Styllo.", { status: res.status });
        }
      );
    }, function () {
      throw fail("network_error", "Could not reach Styllo. Check apiBase.");
    });
  }

  function mirrorUrl(session, embed) {
    var url = session.mirrorUrl || (cfg.mirrorBase || cfg.apiBase) + session.mirrorPath;
    return embed ? url + (url.indexOf("?") < 0 ? "?" : "&") + "embed=1" : url;
  }

  function el(tag, css, attrs) {
    var n = document.createElement(tag);
    n.style.cssText = css;
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    return n;
  }

  function openModal(session) {
    close();
    var url = mirrorUrl(session, true);
    var origin = new URL(url, location.href).origin;
    var prevFocus = document.activeElement;
    var de = document.documentElement;
    var prevOverflow = de.style.overflow;
    var overlay = el("div", "position:fixed;inset:0;z-index:2147483000;background:rgba(9,9,11,.82);display:flex;align-items:center;justify-content:center;padding:max(8px,env(safe-area-inset-top)) 8px 8px", {
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Virtual try-on: " + (session.product && session.product.name ? session.product.name : "product"),
    });
    var box = el("div", "position:relative;width:min(1100px,100%);height:min(780px,100%);background:#0b0b10;border:1px solid rgba(255,255,255,.12);border-radius:16px;overflow:hidden");
    var btn = el("button", "position:absolute;top:8px;right:8px;z-index:1;min-width:44px;min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.6);color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer", { type: "button", "aria-label": "Close try-on" });
    btn.textContent = "Close";
    var frame = el("iframe", "width:100%;height:100%;border:0;background:#0b0b10", {
      src: url,
      title: "Styllo virtual try-on",
      allow: "camera; microphone; clipboard-write; fullscreen",
    });
    box.appendChild(btn);
    box.appendChild(frame);
    overlay.appendChild(box);

    function onKey(e) {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab") return;
      // Keep Tab inside the dialog (close button and frame).
      if (document.activeElement === btn && !e.shiftKey) {
        e.preventDefault();
        frame.focus();
      } else if (document.activeElement !== btn) {
        e.preventDefault();
        btn.focus();
      }
    }
    function onMsg(e) {
      if (e.origin !== origin || e.source !== frame.contentWindow || !e.data || typeof e.data.type !== "string" || e.data.type.indexOf("styllo:") !== 0) return;
      if (e.data.type === "styllo:close") close();
      else emit(e.data.type.slice(7), e.data.detail);
    }
    btn.addEventListener("click", close);
    overlay.addEventListener("mousedown", function (e) {
      if (e.target === overlay) close();
    });
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("message", onMsg);
    de.style.overflow = "hidden";
    document.body.appendChild(overlay);
    btn.focus();
    modal = {
      destroy: function () {
        document.removeEventListener("keydown", onKey, true);
        window.removeEventListener("message", onMsg);
        de.style.overflow = prevOverflow;
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        if (prevFocus && prevFocus.focus) prevFocus.focus();
      },
    };
    emit("open", { sessionId: session.sessionId, mode: "modal" });
  }

  function close() {
    if (!modal) return;
    var m = modal;
    modal = null;
    m.destroy();
    emit("close", {});
  }

  /** tryOn({ productId, variantId?, product?, mode? }) -> Promise<session>. Call from a click handler. */
  function tryOn(opts) {
    if (!cfg) return Promise.reject(fail("not_initialized", "Call Styllo.init({ publishableKey }) first."));
    if (!opts || opts.productId == null || opts.productId === "") return Promise.reject(fail("invalid_input", "Styllo.tryOn needs a productId."));
    var tab = (opts.mode || cfg.mode) === "tab";
    // Open the tab synchronously so popup blockers allow it.
    var win = tab ? window.open("", "_blank") : null;
    return createSession(opts).then(
      function (session) {
        emit("session", { sessionId: session.sessionId, expiresAt: session.expiresAt, product: session.product });
        if (win) {
          win.opener = null;
          win.location.href = mirrorUrl(session, false);
          emit("open", { sessionId: session.sessionId, mode: "tab" });
        } else {
          openModal(session);
        }
        return session;
      },
      function (err) {
        if (win) win.close();
        throw err;
      }
    );
  }

  var api = { version: VERSION, init: init, tryOn: tryOn, on: on, close: close };
  return api;
});
