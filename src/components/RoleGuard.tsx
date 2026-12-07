import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import type { User, UserRole } from '../data/types';
import { registerUnauthorizedHandler } from '../lib/apiClient';
import { authService, clearCachedApiUser } from '../services/authService';
import { sessionService } from '../services/sessionService';
import { LoadingState } from './LoadingState';

export interface RoleGuardDecision {
  allow: boolean;
  clearSession: boolean;
  redirectTo: string | null;
}

export function resolveRoleGuardDecision(
  user: User | null,
  requiredRole: UserRole
): RoleGuardDecision {
  if (!user) {
    return {
      allow: false,
      clearSession: false,
      redirectTo: requiredRole === 'ADMIN' ? '/admin/login' : '/login',
    };
  }
  if (!user.isActive) {
    return {
      allow: false,
      clearSession: true,
      redirectTo: '/login',
    };
  }
  if (user.role !== requiredRole) {
    return {
      allow: false,
      clearSession: false,
      redirectTo: user.role === 'ADMIN' ? '/admin/dashboard' : '/applicant/dashboard',
    };
  }
  return {
    allow: true,
    clearSession: false,
    redirectTo: null,
  };
}

interface GuardState {
  checking: boolean;
  user: User | null;
  redirectTo: string | null;
}

export function RoleGuard({
  role,
  children,
}: {
  role: UserRole;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const [state, setState] = useState<GuardState>({
    checking: true,
    user: null,
    redirectTo: null,
  });

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      clearCachedApiUser();
      navigate(role === 'ADMIN' ? '/admin/login' : '/login', { replace: true });
    });
    return () => {
      registerUnauthorizedHandler(null);
    };
  }, [navigate, role]);

  useEffect(() => {
    let active = true;
    sessionService
      .getSessionUser()
      .then(async (user) => {
        if (!active) return;
        const decision = resolveRoleGuardDecision(user, role);
        if (decision.clearSession) {
          await authService.logout();
        }
        if (active) {
          setState({
            checking: false,
            user: decision.allow ? user : null,
            redirectTo: decision.redirectTo,
          });
        }
      })
      .catch(() => {
        if (active) {
          clearCachedApiUser();
          const decision = resolveRoleGuardDecision(null, role);
          setState({ checking: false, user: null, redirectTo: decision.redirectTo });
        }
      });

    return () => {
      active = false;
    };
  }, [role]);

  if (state.checking) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <LoadingState rows={4} label="Checking access..." />
      </div>
    );
  }

  if (state.redirectTo) {
    return <Navigate to={state.redirectTo} replace />;
  }

  if (!state.user) {
    return <Navigate to={role === 'ADMIN' ? '/admin/login' : '/login'} replace />;
  }

  return <>{children}</>;
}

export function GuestOnly({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ checking: boolean; user: User | null }>({
    checking: true,
    user: null,
  });

  useEffect(() => {
    let active = true;
    sessionService
      .getSessionUser()
      .then(async (user) => {
        if (!active) return;
        if (user && !user.isActive) {
          await authService.logout();
          if (active) setState({ checking: false, user: null });
          return;
        }
        setState({ checking: false, user });
      })
      .catch(() => {
        if (active) setState({ checking: false, user: null });
      });

    return () => {
      active = false;
    };
  }, []);

  if (state.checking) {
    return (
      <div className="mx-auto max-w-md p-8">
        <LoadingState rows={3} label="Checking session..." />
      </div>
    );
  }

  if (state.user) {
    return (
      <Navigate
        to={state.user.role === 'ADMIN' ? '/admin/dashboard' : '/applicant/dashboard'}
        replace
      />
    );
  }

  return <>{children}</>;
}
