import { Injectable, signal } from '@angular/core';

const themeKey = 'xc-portfolio-admin-theme';
type AdminTheme = 'light' | 'dark';

@Injectable({ providedIn: 'root' })
export class LocalAdminTheme {
  private readonly mode = signal<AdminTheme>(this.initialTheme());
  readonly value = this.mode.asReadonly();

  toggle(): void {
    const next = this.mode() === 'light' ? 'dark' : 'light';
    this.mode.set(next);
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      // The current theme still works without browser storage.
    }
  }

  private initialTheme(): AdminTheme {
    try {
      const preference = localStorage.getItem(themeKey) ?? localStorage.getItem('xcportfolio-theme');
      return preference === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  }
}
