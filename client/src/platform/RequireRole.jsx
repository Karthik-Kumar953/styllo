import { Link, Navigate, useLocation } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "./auth.jsx";
import { PATHS } from "./paths.js";
import { EmptyState, ErrorState, Skeleton } from "./ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";

/**
 * Gate children by role. `roles` omitted = any signed-in user.
 * Not signed in -> /login?next=<here>. Signed in with the wrong role -> a
 * clear explanation (the server enforces the real permission anyway).
 */
export default function RequireRole({ roles, children, forbidden }) {
  const auth = useAuth();
  const location = useLocation();

  if (auth.loading) {
    return (
      <div role="status" className="flex flex-col gap-3 p-4">
        <span className="sr-only">Checking your session…</span>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (auth.status === "error") {
    return (
      <ErrorState
        title="Couldn't verify your session"
        error={{ message: "We couldn't reach the server to check your sign-in." }}
        onRetry={auth.retryMe}
      />
    );
  }
  if (!auth.isAuthenticated) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`${PATHS.login}?next=${next}`} replace />;
  }
  if (roles && !roles.includes(auth.role)) {
    return (
      forbidden || (
        <EmptyState
          icon={ShieldAlert}
          title="This area isn't available for your account"
          description={`You're signed in as ${auth.user?.email || "a user"} (${auth.role}). This section needs: ${roles.join(", ")}.`}
          action={
            <Link to={PATHS.shop}>
              <MirrorButton variant="secondary" tabIndex={-1}>
                Back to the shop
              </MirrorButton>
            </Link>
          }
        />
      )
    );
  }
  return children;
}
