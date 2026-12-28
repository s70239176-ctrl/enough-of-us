import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo } from 'react';
import { Layout, Notice } from './components';
import { backendFor } from './config';
import { AppContext } from './hooks';
import { Contribute } from './pages/Contribute';
import { CreatePot } from './pages/CreatePot';
import { Home } from './pages/Home';
import { PotPage } from './pages/PotPage';
import { NotFound, Proof } from './pages/Proof';
import { Slips } from './pages/Slips';
import { type Route, useLocation } from './router';

const TITLES: Record<Route['page'], string> = {
  home: 'A fund that can refund you without knowing who you are',
  pot: 'Fund',
  contribute: 'Contribute',
  slips: 'My return slips',
  create: 'Open a fund',
  proof: 'Proof',
  notFound: 'Not found',
};

function Page({ route }: { route: Exclude<Route, { page: 'home' }> }) {
  switch (route.page) {
    case 'pot':
      return <PotPage key={route.pot} address={route.pot} cheat={route.cheat === true} />;
    case 'contribute':
      return <Contribute key={route.pot} pot={route.pot} />;
    case 'slips':
      return <Slips />;
    case 'create':
      return <CreatePot />;
    case 'proof':
      return <Proof />;
    case 'notFound':
      return <NotFound />;
  }
}

class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error', error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="container page">
          <Notice tone="error" title="Something went wrong on this page">
            Your slips are safe in this browser. <a href="#/">Go to the start</a> or reload the page.
          </Notice>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const { practice, route } = useLocation();
  const backend = useMemo(() => backendFor(practice), [practice]);
  const context = useMemo(() => ({ backend, practice }), [backend, practice]);

  useEffect(() => {
    document.title = `${practice ? 'Practice · ' : ''}${TITLES[route.page]} · Enough of Us`;
  }, [practice, route.page]);

  return (
    <AppContext.Provider value={context}>
      <Layout page={route.page}>
        {/* The key starts every page afresh when the mode changes, so nothing typed or chosen in practice reaches a live form. */}
        <ErrorBoundary key={practice ? 'practice' : 'live'} resetKey={JSON.stringify(route)}>
          {/* The home page has full-width bands; every other page sits in one column. */}
          {route.page === 'home' ? (
            <Home />
          ) : (
            <div className="container page">
              <Page route={route} />
            </div>
          )}
        </ErrorBoundary>
      </Layout>
    </AppContext.Provider>
  );
}
