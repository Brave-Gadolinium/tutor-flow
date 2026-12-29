import { useEffect, useState } from "react";
import { Button } from "../../../shared/design";
import "./showMore.css";

export function useVisibleItems<T>(items: readonly T[], pageSize: number) {
  const [visibleCount, setVisibleCount] = useState(pageSize);

  useEffect(() => {
    setVisibleCount(pageSize);
  }, [items, pageSize]);

  return {
    visibleItems: items.slice(0, visibleCount),
    remaining: Math.max(0, items.length - visibleCount),
    showMore: () => setVisibleCount((current) => Math.min(current + pageSize, items.length)),
  };
}

export function ShowMoreButton({ remaining, pageSize = 4, onClick }: { remaining: number; pageSize?: number; onClick: () => void }) {
  if (remaining <= 0) return null;
  return (
    <div className="tf-show-more">
      <Button type="button" variant="secondary" onClick={onClick}>
        Показать следующие {Math.min(remaining, pageSize)}
      </Button>
    </div>
  );
}
