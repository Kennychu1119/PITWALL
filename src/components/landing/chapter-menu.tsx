"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Menu, X, ArrowUpRight } from "lucide-react";
import circuits from "./circuits.json";

const chapters = [
  ["machine", "The machine", "Carbon exterior / surface scan"],
  ["materials", "Inspection", "Chassis / component study"],
  ["loads", "Under load", "Suzuka / tyres and energy"],
  ["strategy", "The call", "Suzuka / pit strategy"],
  ["circuits", "Circuit atlas", "Three physical road profiles"],
  ["finish", "Your pit wall", "Enter Race Control"],
];
export function ChapterMenu({ href }: { href: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, show] = useState(0);
  return (
    <>
      <button
        className="chapter-trigger"
        aria-haspopup="dialog"
        aria-label="Open chapters"
        onClick={() => dialog.current?.showModal()}
      >
        <Menu size={19} />
      </button>
      <dialog
        ref={dialog}
        className="chapter-dialog"
        aria-label="Chapter index"
      >
        <div className="index-top">
          <span className="ls-kicker">PITWALL / Chapters</span>
          <div>
            <Link prefetch={false} href={href}>
              Enter Race Control <ArrowUpRight size={15} />
            </Link>
            <button
              aria-label="Close chapters"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
        </div>
        <div className="index-body">
          <nav aria-label="Experience chapters">
            {chapters.map(([id, label], i) => (
              <a
                key={id}
                href={"#" + id}
                onFocus={() => show(i)}
                onPointerEnter={() => show(i)}
                onClick={() => dialog.current?.close()}
                data-selected={i === preview}
              >
                <span>{label}</span>
                <b aria-hidden="true">↗</b>
              </a>
            ))}
          </nav>
          <figure className="index-art" data-preview={preview}>
            <div key={preview} className="index-image">
              {preview === 3 ? (
                <strong>
                  −0.244<small> s</small>
                </strong>
              ) : preview === 4 ? (
                <svg viewBox="0 0 500 280" aria-hidden="true">
                  <path
                    d={
                      "M" +
                      circuits[2].points.map((p) => p.join(",")).join("L") +
                      "Z"
                    }
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                </svg>
              ) : preview === 5 ? (
                <strong>
                  PIT
                  <br />
                  WALL.
                </strong>
              ) : null}
            </div>
            <figcaption>{chapters[preview][2]}</figcaption>
          </figure>
        </div>
      </dialog>
    </>
  );
}
