import { Menu } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { NASHMAX } from "../brand";

/*
 * NashMax site chrome for the `nashmax` build. The solver is published at `<site>/solvers/`,
 * so every site link is one level up.
 */

/** NASHMAX on a 7-row dot grid; the X's centre dot is the lit one. Same drawing as the site's sprite. */
const WORDMARK = [
  "#...#..###...###..#...#.#...#..###..#...#",
  "#...#.#...#.#...#.#...#.##.##.#...#.#...#",
  "##..#.#...#.#.....#...#.#.#.#.#...#..#.#.",
  "#.#.#.#####..###..#####.#.#.#.#####...*..",
  "#..##.#...#.....#.#...#.#...#.#...#..#.#.",
  "#...#.#...#.#...#.#...#.#...#.#...#.#...#",
  "#...#.#...#..###..#...#.#...#.#...#.#...#",
];

export function NashMaxLogo() {
  const dots: ReactNode[] = [];
  WORDMARK.forEach((row, y) =>
    [...row].forEach((cell, x) => {
      if (cell !== ".") dots.push(<circle key={`${x}:${y}`} cx={x * 10 + 5} cy={y * 10 + 5} r={3.7} className={cell === "*" ? "lit" : undefined} />);
    }),
  );
  return (
    <svg viewBox="0 0 410 70" fill="currentColor" aria-hidden="true">
      {dots}
    </svg>
  );
}

const SITE_LINKS: Array<{ href: string; label: string; current?: boolean }> = [
  { href: "../spot-check/", label: "Spot Check" },
  { href: "../tutor/", label: "Tutor" },
  { href: "./", label: "Solvers", current: true },
  { href: "../twitch/", label: "Twitch" },
];

/** Logo and the site's main navigation, with Solvers as the current tab. */
export function SiteBrand() {
  return (
    <div className="nm-brand">
      <a className="nm-logo" href="../" aria-label="NashMax home">
        <NashMaxLogo />
      </a>
      <nav className="nm-nav" aria-label="Main">
        {SITE_LINKS.map((link) => (
          <a key={link.label} href={link.href} aria-current={link.current ? "page" : undefined}>
            {link.label}
          </a>
        ))}
      </nav>
    </div>
  );
}

/** The same links in a menu, for widths where the bar has no room for them. */
export function SiteMenu() {
  return (
    <details className="nm-menu">
      <summary aria-label="Menu">
        <Menu size={18} aria-hidden="true" />
      </summary>
      <div className="nm-menu-sheet">
        <a href="../">Home</a>
        {SITE_LINKS.map((link) => (
          <a key={link.label} href={link.href} aria-current={link.current ? "page" : undefined}>
            {link.label}
          </a>
        ))}
      </div>
    </details>
  );
}

/** Riot's Legal Jibber Jabber and trademark notice, with the legal links, as in the site's footer. */
export function RiotNotice() {
  return (
    <p className="rail-fine nm-legal">
      NashMax was created under Riot Games’ “Legal Jibber Jabber” policy using assets owned by Riot Games. Riot Games does not endorse or sponsor
      this project. NashMax isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in
      producing or managing Riot Games properties. Riot Games, Teamfight Tactics and all associated properties are trademarks or registered
      trademarks of Riot Games, Inc. <a href="../terms/">Terms of Service</a> · <a href="../privacy/">Privacy Policy</a>
    </p>
  );
}

/**
 * A number for the Doto dot-matrix face, whose full stop is a cross: each "." becomes a drawn
 * round dot (`.pt`), with the real character kept for screen readers and copying.
 */
export function DotNum({ text }: { text: string }) {
  if (!NASHMAX) return <>{text}</>;
  const parts = text.split(".");
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span className="pt">
              <span className="sr-only">.</span>
            </span>
          )}
          {part}
        </Fragment>
      ))}
    </>
  );
}
