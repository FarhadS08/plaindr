import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Loader2 } from "lucide-react";
import { lazy, Suspense } from "react";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { pageAfterReload } from "./lib/reloadOnMissingPage";
import Home from "./pages/Home";
import SignIn from "./pages/SignIn";
import SignUp from "./pages/SignUp";

// Loaded when first opened, so the home page doesn't bring the dashboard along.
const AppPages = lazy(() => import("./pages/AppPages").then(pageAfterReload));

function PageLoading() {
  return (
    <div
      role="status"
      className="min-h-screen flex items-center justify-center bg-background"
    >
      <Loader2
        aria-hidden
        className="h-5 w-5 text-muted-foreground animate-spin"
      />
      <span className="sr-only">Loading</span>
    </div>
  );
}

function Router() {
  return (
    <Switch>
      <Route path={"/"} component={Home} />
      <Route path={"/sign-in"} component={SignIn} />
      <Route path={"/sign-up"} component={SignUp} />
      <Route component={AppPages} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider
        defaultTheme="light"
        switchable
      >
        <TooltipProvider>
          <Toaster />
          <Suspense fallback={<PageLoading />}>
            <Router />
          </Suspense>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
