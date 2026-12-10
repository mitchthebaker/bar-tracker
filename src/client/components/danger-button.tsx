import type { ComponentProps } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

/** Outlined destructive button for row actions like Void and Revoke. */
export function DangerButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      className={cn("border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive", className)}
      {...props}
    />
  );
}
