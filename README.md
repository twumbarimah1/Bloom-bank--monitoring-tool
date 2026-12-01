# Transaction Monitor UI

Angular 22 app that shows every ESB transaction in one place. It reads from
admin-service `/admin/monitor/*`, which reads the `VW_TXN_MONITOR` view. Design,
SQL and API contract: [`docs/transaction-monitor`](../docs/transaction-monitor/README.md).

## Run

```bash
npm install
npm start            # http://localhost:4200, built-in sample data, any login works
npm run start:api    # real admin-service through the gateway on :8080 (proxy.conf.json)
npm test             # unit tests (Vitest)
npm run build        # production build -> dist/transaction-monitor-ui/browser
```

Node 20.19+ (or 22.12+, 24+). Sign-in uses the admin portal's `POST /admin/doLogin`.
The JWT is kept in `sessionStorage`, so closing the tab signs you out.

## Layout

```
src/app/
  core/
    models.ts            API shapes (mirror the view columns)
    monitor.service.ts   /admin/monitor client; unwraps {errCode, errMsg, result}
    auth.*               login, Bearer token, route guard, sign-out on 401
    mock/                sample data + interceptor, only active when environment.useMockApi
  features/
    login/
    transactions/        totals, partner success rates, filters, table, detail panel
  shared/status-pill.ts
src/environments/        production (same-origin API), development (sample data), api (proxy)
```

## Deploying

The production build is static files. Serve them from the same origin as the gateway
(for example a `/monitor/**` route, or nginx in front of both), so `/admin/...` calls
need no CORS. When serving under a sub-path, build with `--base-href /monitor/`.

Routing uses hash URLs (`/monitor/#/transactions`), so the server only ever serves
`index.html` and the static files. Refreshing the page or opening a bookmarked link
needs no rewrite rule on the gateway or nginx.

## Load on the database

- Auto-refresh runs every 30 seconds, skips hidden tabs, and can be paused (it resumes
  after 10 minutes). The server caches totals, trend and response times for 30 seconds,
  so every open screen shares one query per refresh.
- Totals and the trend reload when the date range changes, on Refresh, and on each auto-refresh.
- Paging and filter changes reload only the table page (50 rows).
