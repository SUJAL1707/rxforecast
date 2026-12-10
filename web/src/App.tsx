import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/components/layout/AppShell";
import { ServerGate } from "@/components/layout/ServerGate";
import { Page } from "@/components/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { APP_NAME } from "@/lib/catalog";
import { DatasetProvider } from "@/lib/dataset";
import { ThemeProvider } from "@/lib/theme";
import { Landing } from "@/pages/Landing";

const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Forecast = lazy(() => import("@/pages/Forecast"));
const Models = lazy(() => import("@/pages/Models"));
const Upload = lazy(() => import("@/pages/Upload"));
const About = lazy(() => import("@/pages/About"));
const NotFound = lazy(() => import("@/pages/NotFound"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      // Client errors (bad input, expired dataset) will not fix themselves on retry.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/forecast": "Forecast",
  "/models": "Model performance",
  "/upload": "Upload data",
  "/about": "About",
};

function DocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = pathname === "/" ? null : (PAGE_TITLES[pathname.replace(/\/+$/, "")] ?? "Page not found");
    document.title = page ? `${page} · ${APP_NAME}` : `${APP_NAME} · Pharma sales forecasting`;
  }, [pathname]);
  return null;
}

function PageFallback() {
  return (
    <Page>
      <Skeleton className="mb-3 h-8 w-56" />
      <Skeleton className="mb-8 h-5 w-96 max-w-full" />
      <Skeleton className="h-80 w-full rounded-2xl" />
    </Page>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <ServerGate>
            <DatasetProvider>
              <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <ScrollToTop />
                <DocumentTitle />
                <Suspense fallback={<PageFallback />}>
                  <Routes>
                    <Route element={<AppShell />}>
                      <Route index element={<Landing />} />
                      <Route path="dashboard" element={<Dashboard />} />
                      <Route path="forecast" element={<Forecast />} />
                      <Route path="models" element={<Models />} />
                      <Route path="upload" element={<Upload />} />
                      <Route path="about" element={<About />} />
                      <Route path="*" element={<NotFound />} />
                    </Route>
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </DatasetProvider>
          </ServerGate>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
