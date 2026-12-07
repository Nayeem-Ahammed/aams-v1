import React, { useRef } from 'react';

export interface TabItem {
  id: string;
  label: string;
  count?: number;
  disabled?: boolean;
}

interface TabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function Tabs({
  items,
  activeId,
  onChange,
  ariaLabel = 'Tabs',
  className = '',
}: TabsProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent, currentIndex: number) => {
    const enabledIndices = items
      .map((item, idx) => (!item.disabled ? idx : -1))
      .filter((idx) => idx !== -1);
    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(currentIndex);
    let nextIndex: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
    } else if (e.key === 'ArrowLeft') {
      nextIndex =
        enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (e.key === 'Home') {
      nextIndex = enabledIndices[0];
    } else if (e.key === 'End') {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetItem = items[nextIndex];
      if (targetItem) {
        onChange(targetItem.id);
        buttonRefs.current[nextIndex]?.focus();
      }
    }
  };

  return (
    <div className={`overflow-x-auto border-b border-cou-border ${className}`}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex min-w-max items-center gap-1"
      >
        {items.map((item, index) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              disabled={item.disabled}
              onClick={() => onChange(item.id)}
              onKeyDown={(e) => handleKeyDown(e, index)}
              className={`inline-flex min-h-[44px] md:min-h-[40px] items-center gap-2 border-b-2 px-3.5 py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isActive
                  ? 'border-cou-blue text-cou-blue'
                  : 'border-transparent text-cou-text-muted hover:text-cou-text-main'
              }`}
            >
              <span>{item.label}</span>
              {item.count !== undefined && (
                <span className="text-xs font-medium text-cou-text-muted tabular-nums">
                  ({item.count})
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
