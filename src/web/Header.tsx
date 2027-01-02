import {
  Cloud,
  Code2,
  Coins,
  FileText,
  FolderOpen,
  Image,
  LogOut,
  User,
  Wrench,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { signOut, useAccount } from "../account/account";
import { run } from "../action";
import { openWebsite } from "../core";
import type { WebPage } from "../core/tauri";
import { fail } from "../store";
import { openFolder } from "../window/actions";
import { goTo, type Page, usePage } from "./page";
import { BrandWordmark } from "./Wordmark";
import styles from "./build.module.css";
import pill from "./credits.module.css";
import { calm, trackGlass } from "./motion";

/** The parts of AakaarIO. Those with `web` are not in the app yet, and open on the website. */
const PAGES: {
  label: string;
  Icon: typeof Code2;
  page?: Page;
  web?: WebPage;
}[] = [
  { label: "Build", Icon: Code2, page: "build" },
  { label: "Templates", Icon: FileText, page: "templates" },
  { label: "Gallery", Icon: Image, page: "gallery" },
  { label: "Deploy", Icon: Cloud, web: "deployer" },
  { label: "Maintain", Icon: Wrench, web: "maintenance" },
];

function PillNav() {
  const here = usePage((state) => state.page);
  const current = PAGES.findIndex((one) => one.page === here);
  const indicator = useRef<HTMLSpanElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const placed = useRef(false);
  const moveTo = (index: number, glide = true) => {
    const item = items.current[index];
    const mark = indicator.current;
    if (!item || !mark) return;
    mark.style.transition = glide && placed.current && !calm() ? "" : "none";
    mark.style.transform = `translateX(${item.offsetLeft}px)`;
    mark.style.width = `${item.offsetWidth}px`;
    mark.style.opacity = "1";
    placed.current = true;
  };
  useLayoutEffect(() => {
    moveTo(current, false);
    void document.fonts.ready.then(() => moveTo(current, false));
  }, [current]);
  return (
    <nav
      aria-label="Pages"
      className={`${styles.pillNav} ${styles.glass}`}
      onMouseLeave={() => moveTo(current)}
      onPointerMove={trackGlass}
    >
      <span ref={indicator} className={styles.pillInd} aria-hidden="true" />
      {PAGES.map(({ label, Icon, page, web }, index) => (
        <button
          key={label}
          ref={(item) => void (items.current[index] = item)}
          type="button"
          className={styles.pillLink}
          aria-current={index === current ? "page" : undefined}
          title={web ? `${label} opens on aakaario.com` : undefined}
          onClick={() => (page ? goTo(page) : web && openWebsite(web).catch(fail))}
          onMouseEnter={() => moveTo(index)}
          onFocus={() => moveTo(index)}
          onBlur={() => moveTo(current)}
        >
          <Icon className={styles.pillIcon} size={18} strokeWidth={1.8} aria-hidden="true" />
          <span className={styles.pillLabel}>{label}</span>
        </button>
      ))}
    </nav>
  );
}

/** ORION stays on the web; this opens it there. */
function OrionButton() {
  return (
    <button
      type="button"
      className={styles.navOrb}
      aria-label="Open ORION CRM in the browser"
      title="ORION CRM opens on aakaario.com"
      onClick={() => openWebsite("orion").catch(fail)}
    >
      <span className={styles.navOrbIcon}>
        <svg viewBox="0 0 48 48" width="30" height="30" aria-hidden="true">
          <defs>
            <linearGradient id="orbPlanet" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffb347" />
              <stop offset="1" stopColor="#ff6b00" />
            </linearGradient>
          </defs>
          <circle cx="24" cy="24" r="12.5" fill="none" stroke="url(#orbPlanet)" strokeWidth="3.4" />
          <g className={styles.navOrbRing}>
            <path
              d="M6.5 33.5c-2.6-3.4 6.4-10.9 17.6-15.7 10.6-4.6 19-5.6 17.6-1.9"
              fill="none"
              stroke="#fff"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <path
              d="M41.7 15.9c1.5 3.6-7.4 10.9-18.2 15.3C13 35.4 6 35.7 6.5 33.5"
              fill="none"
              stroke="#fff"
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity="0.9"
            />
          </g>
        </svg>
      </span>
      <span className={styles.navOrbLabel}>ORION</span>
    </button>
  );
}

function CreditsPill() {
  const credits = useAccount((state) => state.credits);
  if (credits === null) return null;
  const amount = credits.toLocaleString();
  return (
    <span
      className={pill.pill}
      data-low={credits < 20 ? "true" : undefined}
      aria-label={`${amount} credits`}
      title="Your AI credits"
    >
      <Coins size={15} aria-hidden="true" />
      <b>{amount}</b>
      <span className={pill.unit}>credits</span>
    </span>
  );
}

/** The website's top bar: the logo, the parts of AakaarIO, the credits and the account. */
export function ConsoleHeader() {
  const header = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState(false);
  const account = useAccount((state) => state.account);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: MouseEvent) =>
      !header.current?.contains(event.target as Node) && setMenu(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setMenu(false);
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  return (
    <header ref={header} className={styles.header} data-calm={calm() ? "true" : undefined}>
      <span
        className={`${styles.brand} ${styles.brandCapsule} ${styles.glass}`}
        onPointerMove={trackGlass}
        data-capsule
      >
        <BrandWordmark />
        <span className={styles.srOnly}>AakaarIO</span>
      </span>
      <div data-capsule className={styles.pillSlot}>
        <div className={styles.navCluster}>
          <PillNav />
          <OrionButton />
        </div>
      </div>
      <div className={styles.actions} data-capsule>
        <CreditsPill />
        <div className={styles.dropdownWrap}>
          <button
            type="button"
            className={`${styles.avatar} ${styles.glass}`}
            aria-label="Account menu"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
            onPointerMove={trackGlass}
          >
            <User size={18} aria-hidden="true" />
          </button>
          {menu && (
            <div className={`${styles.menu} ${styles.menuRight} ${styles.glass} ${styles.menuPop}`}>
              {account.state === "signed_in" && <p className={styles.menuTitle}>{account.email}</p>}
              <button
                type="button"
                className={styles.menuItem}
                onClick={() => {
                  setMenu(false);
                  void run(openFolder);
                }}
              >
                <FolderOpen size={16} aria-hidden="true" /> {openFolder.title}
              </button>
              <div className={styles.menuDivider} />
              <button
                type="button"
                className={`${styles.menuItem} ${styles.menuItemDanger}`}
                onClick={() => signOut().catch(fail)}
              >
                <LogOut size={16} aria-hidden="true" /> Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
