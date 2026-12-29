import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';

import { CaptureCard } from './capture-card';
import { AppShell, type NavItem } from './components/layout/app-shell';
import { Toaster } from './components/ui/sonner';
import { healthText, useHealth } from './health';
import { HomeIcon } from './lib/icons';
import { createQueryClient } from './lib/query';
import { NotificationsCard } from './notifications-card';
import { AccountActions, SignInGate } from './sign-in';
import { TodayCards } from './today-cards';
import { WeeklyReviewCard } from './weekly-review';

// Every page URL lives here (docs/directory-rules.md in the central repository).
const pages = { overview: '/' } as const;

// Main menu (LNB) items, in display order.
const nav: NavItem[] = [{ to: pages.overview, label: 'Overview', icon: HomeIcon }];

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
            <Routes>
              <Route path={pages.overview} element={<Overview />} />
            </Routes>
          </AppShell>
        </SignInGate>
        <Toaster />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
