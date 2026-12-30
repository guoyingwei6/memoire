import siteSettings, { colorScheme } from 'virtual:moire-site-settings';
import rootIndex from 'virtual:moire-root-index';

export type NavigationItem = {
  label: string;
  icon: string;
  href: string;
  external?: boolean;
};

export type FooterLink = {
  label: string;
  href: string;
  external?: boolean;
};

export type SiteSettings = {
  site: {
    title: string;
    author: string;
    description: string;
    domain: string;
    logoEmoji: string;
    lang?: string;
    rtl: boolean;
  };
  social: {
    twitter: string;
    instagram: string;
    github: string;
    youtube: string;
    mastodon: string;
    email: string;
  };
  colors: {
    background: string;
    text: string;
    secondary: string;
    link: string;
  };
  navigation: NavigationItem[];
  features: {
    qrCode: boolean;
    tags: boolean;
    archive: boolean;
    previousNext: boolean;
    footer: boolean;
    metadata: boolean;
    folderName: boolean;
  };
};

const settings: SiteSettings = siteSettings;
const defaultSettings = JSON.parse(JSON.stringify(settings)) as SiteSettings;

const siteUrl = settings.site.domain;

const rootNavigation = (type: 'sidebar' | 'header' | 'footer'): NavigationItem[] | null => (
  rootIndex.menu
    ? rootIndex.menu
      .filter((item) => item.type === type)
      .map((item) => ({
        label: item.label,
        icon: item.icon,
        href: item.href,
        external: !item.href.startsWith('/')
      }))
    : null
);

const filterFeatureLinks = (items: NavigationItem[]) => items.filter((item) => (
  (settings.features.tags || item.href !== '/tags/')
  && (settings.features.archive || item.href !== '/archive/')
));

const navigation = filterFeatureLinks(
  rootIndex.menu
    ? rootNavigation('sidebar') ?? []
    : settings.navigation
);

const headerNavigation = filterFeatureLinks(
  rootIndex.menu
    ? rootNavigation('header') ?? []
    : []
);

const footerNavigation = filterFeatureLinks(
  rootIndex.menu
    ? rootNavigation('footer') ?? []
    : []
);

const socialLinks = [
  ['Twitter', settings.social.twitter],
  ['Instagram', settings.social.instagram],
  ['GitHub', settings.social.github],
  ['YouTube', settings.social.youtube],
  ['Mastodon', settings.social.mastodon],
  ['Email', settings.social.email ? `mailto:${settings.social.email.replace(/^mailto:/, '')}` : '']
] as const;

const aboutNavigation = [
  ...navigation,
  ...headerNavigation,
  ...footerNavigation
].find((item) => item.href === '/about/' || item.href.startsWith('/about/'));

const footerLinkCandidates: FooterLink[] = [
  ...footerNavigation.map(({ label, href, external }) => ({ label, href, external })),
  { label: 'Search', href: '/search/' },
  ...(settings.features.tags ? [{ label: 'Tags', href: '/tags/' }] : []),
  ...(settings.features.archive ? [{ label: 'Archive', href: '/archive/' }] : []),
  { label: 'RSS feed', href: '/feed.xml' },
  ...socialLinks
    .filter(([, href]) => Boolean(href))
    .map(([label, href]) => ({ label, href, external: true })),
  ...(settings.features.qrCode ? [{ label: 'QR Code', href: '/qr/' }] : []),
  ...(aboutNavigation
    ? [{ label: aboutNavigation.label || 'About', href: aboutNavigation.href, external: aboutNavigation.external }]
    : [])
];

const footerLinks = footerLinkCandidates.filter((item, index, items) => (
  items.findIndex((candidate) => candidate.href === item.href) === index
));

export const config = {
  title: settings.site.title,
  author: settings.site.author,
  description: settings.site.description,
  keywords: 'blog, Apple Notes, notes, photos, music, video',
  url: siteUrl,
  domain: siteUrl,
  logoEmoji: settings.site.logoEmoji,
  lang: settings.site.lang ?? 'en',
  colorScheme,
  rtl: settings.site.rtl,
  social: settings.social,
  colors: settings.colors,
  features: settings.features,
  navigation,
  headerNavigation,
  autoDiscoverNavigation: rootIndex.menu === null,
  indexConfigurationIssues: rootIndex.issues,
  footerLinks
};

const HIDDEN_INSPECTION_PROPERTIES = new Set(['password', '密码', 'locked', '锁定', 'private']);
const publicRootProperties = Object.fromEntries(
  Object.entries(rootIndex.properties).filter(([key]) => !HIDDEN_INSPECTION_PROPERTIES.has(key))
);

export const configInspection = {
  defaults: defaultSettings,
  rootIndex: {
    properties: publicRootProperties,
    menu: rootIndex.menu,
    issues: rootIndex.issues
  },
  effective: {
    site: settings.site,
    social: settings.social,
    colors: settings.colors,
    features: settings.features,
    navigation,
    headerNavigation,
    footerLinks,
    autoDiscoverNavigation: rootIndex.menu === null
  }
};
