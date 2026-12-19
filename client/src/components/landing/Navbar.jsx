import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { Sparkles, Menu, X } from "lucide-react";

export default function Navbar({ onGetStarted }) {
  const [open, setOpen] = useState(false);

  const links = [
    { label: "Features", href: "#features" },
    { label: "How It Works", href: "#how-it-works" },
    { label: "Compare", href: "#compare" },
  ];

  // Entry points into the shopping platform (routes mounted in App.jsx).
  const platformLinks = [
    { label: "Shop", to: "/shop" },
    { label: "Stylist", to: "/stylist" },
    { label: "Mirror", to: "/mirror" },
    { label: "Wardrobe", to: "/wardrobe" },
  ];
  const linkFocus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300 rounded-md";

  return (
    <motion.nav
      initial={{ y: -80 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.6, ease: "easeOut" }}
      className="fixed top-0 w-full z-50 glass"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between h-16">
        {/* Logo */}
        <a href="#" className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-primary-400" />
          <span className="text-xl font-display font-bold gradient-text">Styllo</span>
        </a>

        {/* Desktop links */}
        <div className="hidden lg:flex items-center gap-6">
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className={`text-sm text-zinc-400 hover:text-white transition-colors ${linkFocus}`}
            >
              {l.label}
            </a>
          ))}
        </div>

        {/* Platform links */}
        <div role="group" aria-label="Platform" className="hidden md:flex items-center gap-5">
          {platformLinks.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className={`text-sm font-medium text-zinc-300 hover:text-white transition-colors ${linkFocus}`}
            >
              {l.label}
            </Link>
          ))}
        </div>

        {/* CTA */}
        <div className="hidden md:flex items-center gap-3">
          <Link
            to="/login"
            className={`text-sm font-medium text-zinc-300 hover:text-white transition-colors ${linkFocus}`}
          >
            Sign in
          </Link>
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={onGetStarted}
            className="px-5 py-2 rounded-full bg-gradient-to-r from-primary-600 to-rose-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-primary-500/25 transition-shadow"
          >
            Get Started
          </motion.button>
        </div>

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="landing-mobile-menu"
          className="lg:hidden flex h-11 w-11 items-center justify-center rounded-lg text-zinc-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
        >
          {open ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            id="landing-mobile-menu"
            className="lg:hidden glass border-t border-white/5 overflow-hidden"
          >
            <div className="px-4 py-4 flex flex-col gap-1">
              {platformLinks.map((l) => (
                <Link
                  key={l.to}
                  to={l.to}
                  onClick={() => setOpen(false)}
                  className="text-sm font-medium text-zinc-200 hover:text-white min-h-11 flex items-center"
                >
                  {l.label}
                </Link>
              ))}
              <Link
                to="/login"
                onClick={() => setOpen(false)}
                className="text-sm font-medium text-zinc-200 hover:text-white min-h-11 flex items-center"
              >
                Sign in
              </Link>
              <div className="my-1 border-t border-white/5" />
              {links.map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="text-sm text-zinc-400 hover:text-white min-h-11 flex items-center"
                >
                  {l.label}
                </a>
              ))}
              <button
                onClick={() => { setOpen(false); onGetStarted(); }}
                className="mt-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-primary-600 to-rose-500 text-white text-sm font-medium text-center"
              >
                Get Started — Free
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.nav>
  );
}
