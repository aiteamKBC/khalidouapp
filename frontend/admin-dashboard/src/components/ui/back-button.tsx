import { useAdminText } from "@/i18n/admin-text";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

interface BackButtonProps extends Omit<ButtonProps, "asChild" | "onClick"> {
  fallbackHref: string;
}

export function BackButton({ fallbackHref, children, type = "button", ...props }: BackButtonProps) {
  const tx = useAdminText();
  const router = useRouter();

  function handleBack() {
    if (router.history.canGoBack()) {
      router.history.back();
      return;
    }

    router.history.replace(fallbackHref);
  }

  return (
    <Button type={type} onClick={handleBack} {...props}>
      <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
      {children === undefined ? tx("Back") : children}
    </Button>
  );
}
