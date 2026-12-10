import { CircleAlert, CircleCheck } from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";

/** Error (role=alert) and success (role=status) banners. */
export function Messages({ error, notice }: { error: string | null; notice: string | null }) {
  if (!error && !notice) return null;
  return (
    <div className="grid gap-2">
      {error && (
        <Alert variant="destructive" className="border-destructive/40 bg-destructive/5">
          <CircleAlert />
          <AlertTitle className="line-clamp-none">{error}</AlertTitle>
        </Alert>
      )}
      {notice && (
        <Alert role="status" data-testid="notice" className="border-success/30 bg-success-muted text-success">
          <CircleCheck />
          <AlertTitle className="line-clamp-none">{notice}</AlertTitle>
        </Alert>
      )}
    </div>
  );
}
