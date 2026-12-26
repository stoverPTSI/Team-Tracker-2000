import type { ReactNode } from 'react';

export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <img src="./ptsi-logo-reversed.png" alt="ProTech Skills Institute" />
          <div className="auth-app-name">Team Tracker</div>
        </div>
        <div className="auth-body">
          <h1>{title}</h1>
          {children}
        </div>
      </div>
    </div>
  );
}
