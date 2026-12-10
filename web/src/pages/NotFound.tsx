import { Link } from "react-router-dom";
import { Page } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <Page className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <p className="text-sm font-medium text-primary">404</p>
      <h1 className="mt-2 text-section">Page not found</h1>
      <p className="mt-2 text-muted-foreground">That address does not match any page.</p>
      <Button asChild className="mt-6">
        <Link to="/">Back to home</Link>
      </Button>
    </Page>
  );
}
