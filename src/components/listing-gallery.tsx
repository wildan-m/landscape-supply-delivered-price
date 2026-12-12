"use client";

import { useState } from "react";
import { ImageIcon } from "./icons";
import { cx } from "./ui";

interface Photo {
  id: string;
  largeUrl: string;
  thumbUrl: string;
  width: number;
  height: number;
}

/** Main photo plus thumbnails. Renditions are pre-sized on upload, so plain img tags load fast. */
export function ListingGallery({ photos, title }: { photos: Photo[]; title: string }) {
  const [index, setIndex] = useState(0);
  const current = photos[index];
  if (!current) {
    return (
      <div className="grid aspect-[4/3] place-items-center rounded-2xl bg-stone-200/70 text-stone-400">
        <ImageIcon className="size-10" />
      </div>
    );
  }
  return (
    <div>
      <div className="overflow-hidden rounded-2xl bg-stone-200">
        <img src={current.largeUrl} alt={title} width={current.width} height={current.height} className="aspect-[4/3] w-full object-cover" fetchPriority="high" />
      </div>
      {photos.length > 1 ? (
        <div className="mt-3 flex gap-2">
          {photos.map((photo, photoIndex) => (
            <button
              key={photo.id}
              type="button"
              onClick={() => setIndex(photoIndex)}
              aria-label={`Photo ${photoIndex + 1} of ${photos.length}`}
              aria-current={photoIndex === index}
              className={cx(
                "overflow-hidden rounded-lg ring-2 ring-offset-2 ring-offset-[var(--color-paper)] transition",
                photoIndex === index ? "ring-moss-600" : "ring-transparent opacity-80 hover:opacity-100",
              )}
            >
              <img src={photo.thumbUrl} alt="" width={96} height={72} className="h-[72px] w-24 object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
