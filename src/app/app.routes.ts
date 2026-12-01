import { Routes } from '@angular/router';

import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in · Transaction Monitor',
    loadComponent: () => import('./features/login/login').then((m) => m.LoginPage),
  },
  {
    path: 'transactions',
    title: 'Transactions · Transaction Monitor',
    canActivate: [authGuard],
    loadComponent: () => import('./features/transactions/transactions').then((m) => m.TransactionsPage),
  },
  { path: '', pathMatch: 'full', redirectTo: 'transactions' },
  { path: '**', redirectTo: 'transactions' },
];
