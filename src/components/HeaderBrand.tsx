import React from 'react';
import { Link } from 'react-router-dom';

export const COU_LOGO_SRC = '/assets/aistudio/cou-logo_1054cf99.png';

interface HeaderBrandProps {
  to: string;
  onClick?: () => void;
}

export function HeaderBrand({ to, onClick }: HeaderBrandProps) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="flex min-w-0 shrink items-center gap-2.5 sm:gap-3"
    >
      <img
        src={COU_LOGO_SRC}
        alt="Comilla University Logo"
        className="h-9 w-9 shrink-0 object-contain sm:h-10 sm:w-10"
      />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-bold tracking-tight text-cou-text-main sm:text-base lg:text-lg">
          Comilla University
        </span>
        <span className="truncate text-[11px] font-medium text-cou-text-muted lg:text-xs">
          Undergraduate Admission 2026-2027
        </span>
      </span>
    </Link>
  );
}
