import { Routes } from '@angular/router';
import { LOCAL_PORTFOLIO } from './core/api.config';
import { LocalPortfolioPage } from './pages/local-portfolio/local-portfolio.page';
import { authGuard } from './core/auth.guard';
import { LoginPage } from './pages/login/login.page';

export const routes: Routes = [
  { path: 'login', component: LoginPage },
  ...(LOCAL_PORTFOLIO ? [{
    path: 'cv-wizard',
    loadComponent: () => import('./pages/cv-wizard/cv-wizard.page').then((page) => page.CvWizardPage),
    canActivate: [authGuard],
  }] : []),
  {
    path: 'about-contact',
    loadComponent: () => import('./pages/dashboard/dashboard.page').then((page) => page.DashboardPage),
    canActivate: [authGuard],
    data: { profileOnly: true },
  },
  { path: '', component: LocalPortfolioPage, canActivate: [authGuard] },
  { path: '**', redirectTo: '' },
];
