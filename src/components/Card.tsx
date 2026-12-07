import React from 'react';

interface CardProps {
  banner?: string;
  title?: string;
  children: React.ReactNode;
  className?: string;
}

export function Card({ banner, title, children, className = '' }: CardProps) {
  return (
    <section className={`rounded-[4px] border border-cou-border bg-cou-surface ${className}`}>
      {banner && (
        <div className="cou-section-banner">
          <h2 className="text-base font-semibold text-white">{banner}</h2>
        </div>
      )}
      {!banner && title && (
        <div className="border-b border-cou-border px-5 py-3.5">
          <h2 className="text-base font-semibold text-cou-text-main">{title}</h2>
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}
