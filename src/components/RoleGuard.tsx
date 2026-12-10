import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { isApiMode } from '../config/dataSource';
import { useFirebaseAuth } from '../contexts/FirebaseContext';
import type { User, UserRole } from '../data/types';
import { registerUnauthorizedHandler } from '../lib/apiClient';
import { authService, clearCachedApiUser } from '../services/authService';
import { sessionService } from '../services/sessionService';
import { ErrorState } from './ErrorState';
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
  const apiMode = isApiMode();
  const { authReady, hydrating, hydrationError, currentUser, refreshCloudState } =
    useFirebaseAuth();

  const [apiState, setApiState] = useState<GuardState>({
    checking: apiMode,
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
    if (!apiMode) return;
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
          setApiState({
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
          setApiState({ checking: false, user: null, redirectTo: decision.redirectTo });
        }
      });

    return () => {
      active = false;
    };
  }, [apiMode, role]);

  if (!apiMode) {
    if (!authReady || hydrating) {
      return (
        <div className="mx-auto max-w-4xl p-6">
          <LoadingState rows={4} label="Loading account & Firestore data..." />
        </div>
      );
    }

    if (hydrationError) {
      return (
        <div className="mx-auto max-w-4xl p-6">
          <ErrorState
            message={hydrationError}
            onRetry={() => void refreshCloudState()}
          />
        </div>
      );
    }

    const decision = resolveRoleGuardDecision(currentUser, role);
    if (decision.clearSession) {
      void authService.logout();
      return <Navigate to="/login" replace />;
    }
    if (decision.redirectTo) {
      return <Navigate to={decision.redirectTo} replace />;
    }
    if (!decision.allow) {
      return <Navigate to={role === 'ADMIN' ? '/admin/login' : '/login'} replace />;
    }
    return <>{children}</>;
  }

  if (apiState.checking) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <LoadingState rows={4} label="Checking access..." />
      </div>
    );
  }

  if (apiState.redirectTo) {
    return <Navigate to={apiState.redirectTo} replace />;
  }

  if (!apiState.user) {
    return <Navigate to={role === 'ADMIN' ? '/admin/login' : '/login'} replace />;
  }

  return <>{children}</>;
}

export function GuestOnly({ children }: { children: React.ReactNode }) {
  const apiMode = isApiMode();
  const { authReady, hydrating, currentUser } = useFirebaseAuth();
  const [apiState, setApiState] = useState<{ checking: boolean; user: User | null }>({
    checking: apiMode,
    user: null,
  });

  useEffect(() => {
    if (!apiMode) return;
    let active = true;
    sessionService
      .getSessionUser()
      .then(async (user) => {
        if (!active) return;
        if (user && !user.isActive) {
          await authService.logout();
          if (active) setApiState({ checking: false, user: null });
          return;
        }
        setApiState({ checking: false, user });
      })
      .catch(() => {
        if (active) setApiState({ checking: false, user: null });
      });

    return () => {
      active = false;
    };
  }, [apiMode]);

  if (!apiMode) {
    if (!authReady) {
      return (
        <div className="mx-auto max-w-md p-8">
          <LoadingState rows={3} label="Checking session..." />
        </div>
      );
    }
    if (currentUser && currentUser.isActive) {
      const isAdminEmail =
        currentUser.email?.trim().toLowerCase() === 'nayeem.ahammed01@gmail.com';
      return (
        <Navigate
          to={
            currentUser.role === 'ADMIN' || isAdminEmail
              ? '/admin/dashboard'
              : '/applicant/dashboard'
          }
          replace
        />
      );
    }
    return <>{children}</>;
  }

  if (apiState.checking) {
    return (
      <div className="mx-auto max-w-md p-8">
        <LoadingState rows={3} label="Checking session..." />
      </div>
    );
  }

  if (apiState.user) {
    return (
      <Navigate
        to={apiState.user.role === 'ADMIN' ? '/admin/dashboard' : '/applicant/dashboard'}
        replace
      />
    );
  }

  return <>{children}</>;
}
