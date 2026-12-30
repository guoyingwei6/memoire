declare module 'virtual:moire-root-index' {
  type MenuItem = {
    label: string;
    icon: string;
    href: string;
    type: 'sidebar' | 'header' | 'footer';
    source: string;
    path: string;
  };

  const configuration: {
    menu: MenuItem[] | null;
    properties: Record<string, string>;
    issues: string[];
  };

  export default configuration;
}

declare module 'virtual:moire-site-settings' {
  type NavigationItem = {
    label: string;
    icon: string;
    href: string;
    external?: boolean;
  };

  const siteSettings: {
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

  export const colorScheme: 'light' | 'dark';
  export default siteSettings;
}
