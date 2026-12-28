/**
 * Hash routes, so the app is plain static files and every link works on any host. Practice-mode routes start with
 * `#/practice`, which makes a practice link impossible to mistake for a live one.
 */
import { useEffect, useState } from 'react';
import { type Address, getAddress, isAddress } from 'viem';

export type Route =
  | { page: 'home' }
  /** `cheat` opens the page at “Try to cheat this fund”. */
  | { page: 'pot'; pot: Address; cheat?: true }
  | { page: 'contribute'; pot: Address }
  | { page: 'slips' }
  | { page: 'create' }
  | { page: 'proof' }
  | { page: 'notFound' };

export interface Location {
  practice: boolean;
  route: Route;
}

export function parseHash(hash: string): Location {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const practice = parts[0] === 'practice';
  const rest = practice ? parts.slice(1) : parts;
  const [first, second, third] = rest;
  let route: Route = { page: 'notFound' };
  if (!first) route = { page: 'home' };
  else if (first === 'slips' && !second) route = { page: 'slips' };
  else if (first === 'create' && !second) route = { page: 'create' };
  else if (first === 'proof' && !second) route = { page: 'proof' };
  else if (first === 'fund' && second && isAddress(second, { strict: false })) {
    if (!third) route = { page: 'pot', pot: getAddress(second) };
    else if (third === 'cheat') route = { page: 'pot', pot: getAddress(second), cheat: true };
    else if (third === 'contribute') route = { page: 'contribute', pot: getAddress(second) };
  }
  return { practice, route };
}

export function href(route: Route, practice: boolean): string {
  const prefix = practice ? '#/practice' : '#';
  switch (route.page) {
    case 'home':
      return practice ? '#/practice' : '#/';
    case 'pot':
      return `${prefix}/fund/${route.pot}${route.cheat ? '/cheat' : ''}`;
    case 'contribute':
      return `${prefix}/fund/${route.pot}/contribute`;
    case 'slips':
    case 'create':
    case 'proof':
      return `${prefix}/${route.page}`;
    case 'notFound':
      return `${prefix}/`;
  }
}

export function navigate(route: Route, practice: boolean) {
  window.location.hash = href(route, practice);
}

export function useLocation(): Location {
  const [location, setLocation] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setLocation(parseHash(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return location;
}
