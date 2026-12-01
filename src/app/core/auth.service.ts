import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { map, Observable } from 'rxjs';

import { environment } from '../../environments/environment';
import { ApiResponse, LoginResult } from './models';

const SESSION_KEY = 'txn-monitor.session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly session = signal<LoginResult | null>(readSession());

  readonly user = this.session.asReadonly();
  readonly isLoggedIn = computed(() => this.session() !== null);

  token(): string | null {
    return this.session()?.token ?? null;
  }

  /** Uses the existing admin portal login (POST /admin/doLogin). */
  login(username: string, password: string): Observable<void> {
    return this.http
      .post<ApiResponse<LoginResult>>(`${environment.apiBase}/admin/doLogin`, { username, password })
      .pipe(
        map((res) => {
          if (res.errCode !== 0 || !res.result?.token) {
            throw new Error(res.errMsg || 'Sign-in failed');
          }
          this.session.set(res.result);
          writeSession(res.result);
        }),
      );
  }

  logout(): void {
    this.session.set(null);
    writeSession(null);
    void this.router.navigate(['/login']);
  }
}

// sessionStorage: closing the tab signs the user out
function readSession(): LoginResult | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as LoginResult) : null;
  } catch {
    return null;
  }
}

function writeSession(value: LoginResult | null): void {
  try {
    if (value) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // storage blocked: session lives in memory only
  }
}
