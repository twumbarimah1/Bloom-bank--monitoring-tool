import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withHashLocation } from '@angular/router';

import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { mockApiInterceptor } from './core/mock/mock-api.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // #/transactions URLs: any static host can serve the app without rewrite rules for deep links
    provideRouter(routes, withComponentInputBinding(), withHashLocation()),
    // mock runs last so it sees the auth header like the real API would
    provideHttpClient(withFetch(), withInterceptors([authInterceptor, mockApiInterceptor])),
  ],
};
