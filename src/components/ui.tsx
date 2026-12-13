"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Compound } from "@/domain/race";
export function Tyre({
  compound,
  small = false,
}: {
  compound: Compound;
  small?: boolean;
}) {
  return (
    <span
      title={`${compound} tyre`}
      aria-label={`${compound} tyre`}
      className={`tyre ${compound} ${small ? "tyre-small" : ""}`}
    >
      {compound[0].toUpperCase()}
    </span>
  );
}
export function InfoDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="info-dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="dialog-title"
    >
      <div className="dialog-heading">
        <h2 id="dialog-title">{title}</h2>
        <button
          onClick={onClose}
          className="icon-button"
          aria-label="Close dialog"
        >
          <X size={20} />
        </button>
      </div>
      <div className="dialog-copy">{children}</div>
      <button className="primary-button" onClick={onClose}>
        Got it
      </button>
    </dialog>
  );
}
