import { QueryClientProvider } from '@tanstack/react-query';
import {
  Bell as NotificationsIcon,
  FileText as ReportsIcon,
  ListChecks as RulesIcon,
} from 'lucide-react';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';

import { CaptureCard } from './capture-card';
import { AppShell, type NavItem } from './components/layout/app-shell';
import { LoadingRegion } from './components/load-state/load-state';
import { Toaster } from './components/ui/sonner';
import { healthText, useHealth } from './health';
import { CalendarIcon, HomeIcon } from './lib/icons';
import { createQueryClient } from './lib/query';
import { NotificationsPage } from './notifications/notifications-page';
import { NotificationsCard } from './notifications-card';
import { ReportsPage } from './reports/reports-page';
import { SchedulePage } from './schedule/schedule-page';
import { AccountActions, SignInGate } from './sign-in';
import { TodayCards } from './today-cards';
import { WeeklyReviewCard } from './weekly-review';

// Every page URL lives here (docs/directory-rules.md in the central repository).
const pages = {
  overview: '/',
  schedule: '/schedule',
  reports: '/reports',
  rules: '/rules',
  notifications: '/notifications',
} as const;

// Loaded on first visit: the form checks bring Zod, which the Overview does not need.
const RulesPage = lazy(() =>
  import('./rules/rules-page').then((page) => ({ default: page.RulesPage })),
);

// Main menu (LNB) items, in display order.
const nav: NavItem[] = [
  { to: pages.overview, label: 'Overview', icon: HomeIcon },
  { to: pages.schedule, label: 'Schedule', icon: CalendarIcon },
  { to: pages.reports, label: 'Reports', icon: ReportsIcon },
  { to: pages.rules, label: 'Rules', icon: RulesIcon },
  { to: pages.notifications, label: 'Notifications', icon: NotificationsIcon },
];

const queryClient = createQueryClient();

function Overview() {
  const health = useHealth();
  return (
    <section aria-labelledby="overview-title" className="flex flex-col gap-4">
      <h1 id="overview-title">Overview</h1>
      <p className="text-body text-muted-foreground">
        A personal home screen that shows today across all apps (workout, meals and sleep, spending,
        study, routines) and links into each app. It reads each app's read-only today_summary tool
        through shared-ai. There is one user (me); sign-in is the shared owner-only sign-in.
      </p>
      <p role="status" className="text-caption">
        {healthText(health)}
      </p>
      <TodayCards />
      <CaptureCard />
      <WeeklyReviewCard />
      <NotificationsCard />
    </section>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SignInGate>
          <AppShell appName="Home" nav={nav} actions={<AccountActions />}>
            <Suspense fallback={<LoadingRegion label="Loading the page" />}>
              <Routes>
                <Route path={pages.overview} element={<Overview />} />
                <Route path={pages.schedule} element={<SchedulePage />} />
                <Route path={pages.reports} element={<ReportsPage />} />
                <Route path={pages.rules} element={<RulesPage />} />
                <Route path={pages.notifications} element={<NotificationsPage />} />
              </Routes>
            </Suspense>
          </AppShell>
        </SignInGate>
        <Toaster />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
