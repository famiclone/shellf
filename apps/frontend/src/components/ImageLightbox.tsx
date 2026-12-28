import { CaretLeftIcon, CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

export interface LightboxImageItem {
  url: string;
  label?: string;
}

interface ImageLightboxProps {
  images: LightboxImageItem[];
  index: number | null;
  onChangeIndex: (next: number) => void;
  onClose: () => void;
}

export function ImageLightbox({
  images,
  index,
  onChangeIndex,
  onClose,
}: ImageLightboxProps) {
  const isOpen = index !== null && images.length > 0;
  const currentIndex =
    isOpen && index >= 0 && index < images.length ? index : 0;
  const current = isOpen ? images[currentIndex] : null;
  const hasMultiple = images.length > 1;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && hasMultiple) {
        onChangeIndex((currentIndex - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && hasMultiple) {
        onChangeIndex((currentIndex + 1) % images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, currentIndex, images.length, hasMultiple, onChangeIndex, onClose]);

  if (!isOpen || !current) return null;

  return createPortal(
    <div
      className="image-lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={current.label ?? "Image preview"}
      onClick={onClose}
    >
      <button
        type="button"
        className="image-lightbox-close"
        aria-label="Close"
        onClick={onClose}
      >
        <XIcon aria-hidden />
      </button>

      {hasMultiple && (
        <button
          type="button"
          className="image-lightbox-nav image-lightbox-nav--prev"
          aria-label="Previous image"
          onClick={(e) => {
            e.stopPropagation();
            onChangeIndex((currentIndex - 1 + images.length) % images.length);
          }}
        >
          <CaretLeftIcon aria-hidden />
        </button>
      )}

      <figure
        className="image-lightbox-stage"
        onClick={(e) => e.stopPropagation()}
      >
        <img src={current.url} alt={current.label ?? ""} />
        {(current.label || hasMultiple) && (
          <figcaption className="image-lightbox-caption">
            <span>{current.label ?? ""}</span>
            {hasMultiple && (
              <span className="image-lightbox-counter">
                {currentIndex + 1} / {images.length}
              </span>
            )}
          </figcaption>
        )}
      </figure>

      {hasMultiple && (
        <button
          type="button"
          className="image-lightbox-nav image-lightbox-nav--next"
          aria-label="Next image"
          onClick={(e) => {
            e.stopPropagation();
            onChangeIndex((currentIndex + 1) % images.length);
          }}
        >
          <CaretRightIcon aria-hidden />
        </button>
      )}
    </div>,
    document.body,
  );
}
