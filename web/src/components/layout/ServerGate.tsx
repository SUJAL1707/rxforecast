import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { RotateCw, ServerCrash, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, apiConfigError } from "@/lib/api";
import { LogoMark } from "./Logo";

/** Show the wake-up screen when /health has not answered within this long. */
const WAKE_SCREEN_AFTER_MS = 3000;
/** Each attempt is abandoned after this long and retried. */
const ATTEMPT_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 2500;
/** Give up (and offer a manual retry) after this long. Render cold starts are usually 30-60 s. */
const GIVE_UP_AFTER_MS = 180_000;

type Phase = "checking" | "waking" | "ready" | "failed";

export function ServerGate({ children }: { children: ReactNode }) {
  const configError = apiConfigError();
  const [phase, setPhase] = useState<Phase>("checking");
  const [elapsed, setElapsed] = useState(0);
  const [run, setRun] = useState(0);
  const started = useRef(0);

  useEffect(() => {
    if (configError) return;
    let cancelled = false;
    let controller: AbortController | null = null;
    started.current = Date.now();
    setPhase("checking");
    setElapsed(0);

    const wakeTimer = setTimeout(() => !cancelled && setPhase((p) => (p === "checking" ? "waking" : p)), WAKE_SCREEN_AFTER_MS);
    const tick = setInterval(() => setElapsed(Date.now() - started.current), 1000);

    const attempt = async () => {
      while (!cancelled) {
        controller = new AbortController();
        const timeout = setTimeout(() => controller?.abort(), ATTEMPT_TIMEOUT_MS);
        try {
          await api.health(controller.signal);
          clearTimeout(timeout);
          if (!cancelled) setPhase("ready");
          return;
        } catch {
          clearTimeout(timeout);
          if (cancelled) return;
          if (Date.now() - started.current > GIVE_UP_AFTER_MS) {
            setPhase("failed");
            return;
          }
          setPhase("waking");
          await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        }
      }
    };
    attempt();

    return () => {
      cancelled = true;
      controller?.abort();
      clearTimeout(wakeTimer);
      clearInterval(tick);
    };
  }, [configError, run]);

  const retry = useCallback(() => setRun((r) => r + 1), []);

  if (configError) {
    return (
      <Screen icon={<Settings className="size-5" />} title="The app is not configured">
        <p>{configError}</p>
      </Screen>
    );
  }
  if (phase === "ready") return <>{children}</>;
  if (phase === "checking") return <div className="min-h-dvh bg-background" aria-busy />;
  if (phase === "failed") {
    return (
      <Screen icon={<ServerCrash className="size-5" />} title="The server is not responding">
        <p>The API did not answer within {Math.round(GIVE_UP_AFTER_MS / 60000)} minutes. It may be down or redeploying.</p>
        <Button onClick={retry} className="mt-6">
          <RotateCw /> Try again
        </Button>
      </Screen>
    );
  }
  const seconds = Math.floor(elapsed / 1000);
  return (
    <Screen icon={<LogoMark className="size-10" />} title="Waking up the free server, about a minute" bare>
      <p>
        The API runs on a free hosting tier that sleeps when nobody is using it. The first request starts it again. This page
        continues by itself as soon as it is ready.
      </p>
      <div className="mx-auto mt-8 h-1 w-56 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Waking the server">
        <div className="h-full w-1/3 animate-[wake_1.4s_ease-in-out_infinite] rounded-full bg-primary" />
      </div>
      <p className="mt-3 text-xs text-subtle-foreground tabular" aria-live="polite">
        {seconds}s elapsed
      </p>
      <style>{`@keyframes wake{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
    </Screen>
  );
}

function Screen({ icon, title, children, bare }: { icon: ReactNode; title: string; children: ReactNode; bare?: boolean }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center animate-in fade-in-0 duration-500">
        <div
          className={
            bare
              ? "mx-auto mb-6 flex w-fit"
              : "mx-auto mb-6 flex size-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
          }
        >
          {icon}
        </div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <div className="mt-3 text-[15px] leading-6 text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}
