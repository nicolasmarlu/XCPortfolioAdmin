import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ToastService } from '../../core/toast.service';
import { LOCAL_PORTFOLIO } from '../../core/api.config';
import { LocalAdminTheme } from '../../core/local-admin-theme';

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule],
  templateUrl: './login.page.html',
})
export class LoginPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly localPortfolio = LOCAL_PORTFOLIO;
  readonly theme = inject(LocalAdminTheme);
  readonly error = signal('');
  readonly passwordVisible = signal(false);
  readonly form = this.fb.nonNullable.group({
    email: [LOCAL_PORTFOLIO ? 'admin@portfolio.test' : 'nicolasmarluti18pro@outlook.com', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { email, password } = this.form.getRawValue();

    try {
      await this.auth.login(email, password);
      if (!this.localPortfolio) this.toast.success('Sesion iniciada.');
      this.router.navigateByUrl('/');
    } catch {
      this.error.set(this.localPortfolio ? 'El correo o la contraseña no coinciden.' : 'Credenciales invalidas.');
      if (!this.localPortfolio) this.toast.error('No se pudo iniciar sesion.');
    }
  }
}

