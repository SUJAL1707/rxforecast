import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Github, Menu, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useDataset } from "@/lib/dataset";
import { APP_NAME, LINKS } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import { DatasetSwitcher } from "./DatasetSwitcher";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/forecast", label: "Forecast" },
  { to: "/models", label: "Model performance" },
  { to: "/upload", label: "Upload" },
  { to: "/about", label: "About" },
];

/** Pages where the active dataset matters, so the switcher is shown. */
const DATA_PAGES = ["/dashboard", "/forecast"];

export function AppShell() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const showSwitcher = DATA_PAGES.includes(pathname);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="shrink-0 rounded-lg" aria-label="Home">
            <Logo />
          </Link>
          <nav className="ml-4 hidden items-center gap-1 lg:flex" aria-label="Main">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground",
                    isActive && "bg-accent text-foreground",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            {showSwitcher && <DatasetSwitcher className="hidden sm:flex" />}
            <ThemeToggle />
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent>
                <SheetTitle className="text-sm font-semibold">Menu</SheetTitle>
                <SheetDescription className="sr-only">Site navigation</SheetDescription>
                <nav className="flex flex-col gap-1" aria-label="Mobile">
                  {NAV.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          "rounded-xl px-3 py-2.5 text-[15px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                          isActive && "bg-accent text-foreground",
                        )
                      }
                    >
                      {item.label}
                    </NavLink>
                  ))}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
        {showSwitcher && (
          <div className="border-t px-4 py-2 sm:hidden">
            <DatasetSwitcher className="w-full" />
          </div>
        )}
      </header>
      <DatasetNotice />
      <main className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-[13px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            {APP_NAME}. Data:{" "}
            <a href={LINKS.kaggle} target="_blank" rel="noreferrer" className="underline-offset-4 hover:text-foreground hover:underline">
              Pharma sales data (Kaggle)
            </a>
            . Every metric is computed from real model output.
          </p>
          <a href={LINKS.github} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-foreground">
            <Github className="size-4" /> SUJAL1707
          </a>
        </div>
      </footer>
    </div>
  );
}

function DatasetNotice() {
  const { notice, dismissNotice } = useDataset();
  if (!notice) return null;
  return (
    <div className="border-b bg-warning-subtle">
      <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-2.5 text-[13px] text-warning-foreground sm:px-6 lg:px-8">
        <p className="flex-1">{notice}</p>
        <button onClick={dismissNotice} className="rounded p-0.5 hover:bg-black/5" aria-label="Dismiss">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
