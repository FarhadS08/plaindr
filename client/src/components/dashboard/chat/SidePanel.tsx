import { useRef, type ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

/** Holds a side column of the chat on screens that are too narrow for it. */
export function SidePanel({
  title,
  side,
  open,
  onClose,
  children,
}: {
  title: string;
  side: "left" | "right";
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const openerRef = useRef<Element | null>(null);

  // Radix gives the focus back only to a SheetTrigger, which there isn't.
  function returnFocus(e: Event) {
    e.preventDefault();
    // "New chat" has already moved it to the question field.
    if (document.activeElement !== document.body) return;
    if (openerRef.current instanceof HTMLElement) {
      openerRef.current.focus({ preventScroll: true });
    }
  }

  return (
    <Sheet open={open} onOpenChange={isOpen => !isOpen && onClose()}>
      <SheetContent
        side={side}
        aria-describedby={undefined}
        className="gap-0"
        onOpenAutoFocus={() => {
          openerRef.current = document.activeElement;
        }}
        onCloseAutoFocus={returnFocus}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}
