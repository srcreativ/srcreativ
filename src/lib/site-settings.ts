import { SITE } from "@/lib/site-config";

export type SiteSettings = {
  brand: {
    name: string;
    description: string;
    email: string;
    phone: string;
    location: string;
  };
  hero: {
    eyebrow: string;
    title: string;
    highlight: string;
    subtitle: string;
    primaryCta: string;
    secondaryCta: string;
  };
  artist: {
    label: string;
    metric: string;
    metricLabel: string;
    title: string;
    highlight: string;
    paragraphs: string[];
  };
  services: { title: string; description: string; points: string[] }[];
  testimonials: { name: string; place: string; text: string }[];
  inquiry: {
    eyebrow: string;
    title: string;
    highlight: string;
    description: string;
    locationLabel: string;
    submitLabel: string;
  };
  footer: {
    headline: string;
    highlight: string;
    availability: string;
    copyrightName: string;
    instagram: string;
    youtube: string;
    facebook: string;
    socialLinks: { label: string; url: string }[];
  };
  theme: {
    background: string;
    foreground: string;
    primary: string;
    card: string;
    radius: number;
    headingScale: number;
    sectionOrder: string[];
    sectionVisibility: Record<string, boolean>;
  };
  media: {
    titleIcon: string;
    heroVideo: string;
    heroPoster: string;
    artistPortrait: string;
    artistNote: string;
    controllerImage: string;
    droneVideo: string;
    gallery: Record<string, string>;
  };
};

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  brand: {
    name: SITE.name,
    description: SITE.description,
    email: SITE.email,
    phone: SITE.phone,
    location: SITE.location,
  },
  hero: {
    eyebrow: "Wedding Photography · Films · Aerials",
    title: "The moments you missed",
    highlight: "matter too",
    subtitle:
      "Honest wedding photographs and films, made with an eye for people, place and the pace of the day.",
    primaryCta: "View Portfolio",
    secondaryCta: "Inquire Now",
  },
  artist: {
    label: "The Artist",
    metric: "400+",
    metricLabel: "Weddings filmed",
    title: "Made around",
    highlight: "your day",
    paragraphs: [
      "SR Studio began with a single camera and a belief: the quiet glances and unplanned laughter matter as much as the grand moments.",
      "We plan carefully, work quietly and stay responsive to the people in front of the lens. The result feels like your wedding, not a production set.",
    ],
  },
  services: [
    {
      title: "Wedding Photography",
      description:
        "Thoughtful coverage from the getting-ready moments through the last goodbye, delivered as a carefully edited gallery.",
      points: [
        "Full-day coverage",
        "High-res edited gallery",
        "Heirloom album",
      ],
    },
    {
      title: "Cinematic Videography",
      description:
        "A film that follows the energy of the day, with room for voices, music and the moments between events.",
      points: ["Highlight reels", "Full feature films", "Teaser trailers"],
    },
    {
      title: "Drone & Aerial",
      description:
        "Licensed aerial coverage that shows the venue, gathering and movement of the celebration from above.",
      points: ["4K aerial footage", "Venue overviews", "Licensed pilots"],
    },
  ],
  testimonials: [
    {
      name: "Ananya & Rohan",
      place: "Udaipur",
      text: "They were everywhere and nowhere at once. Our film made every single guest cry. It's the most precious thing we own.",
    },
    {
      name: "Priya & Karan",
      place: "Goa",
      text: "Punctual, calm and incredibly professional. The drone shots of our beach mandap still give us chills.",
    },
    {
      name: "Meera & Arjun",
      place: "Jaipur",
      text: "Delivered before the promised date and beyond anything we imagined. Every frame feels like art.",
    },
  ],
  inquiry: {
    eyebrow: "Inquire",
    title: "Let's plan your",
    highlight: "celebration",
    description:
      "Tell us the date, place and kind of coverage you need. We will reply with availability and a clear proposal.",
    locationLabel: "Event location",
    submitLabel: "Send Inquiry",
  },
  footer: {
    headline: "Let's make space for",
    highlight: "the real moments",
    availability: "Available worldwide for destination weddings",
    copyrightName: SITE.name,
    instagram: "",
    youtube: "",
    facebook: "",
    socialLinks: [],
  },
  theme: {
    background: "#211f1d",
    foreground: "#f4efe8",
    primary: "#dfb970",
    card: "#292624",
    radius: 4,
    headingScale: 1,
    sectionOrder: [
      "hero",
      "portfolio",
      "drone",
      "ad",
      "artist-profile",
      "services",
      "about",
      "testimonials",
      "inquiry",
    ],
    sectionVisibility: {
      hero: true,
      portfolio: true,
      drone: true,
      ad: true,
      "artist-profile": true,
      services: true,
      about: true,
      testimonials: true,
      inquiry: true,
    },
  },
  media: {
    titleIcon: "/sr-studio-mark.svg",
    heroVideo: "/videos/indian-wedding.mp4",
    heroPoster: "",
    artistPortrait: "",
    artistNote: "",
    controllerImage: "/controller.png",
    droneVideo: "/drone_optimized.mp4",
    gallery: {},
  },
};

export function siteSettingsFrom(value: unknown): SiteSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return DEFAULT_SITE_SETTINGS;
  const source = value as Partial<SiteSettings>;
  return {
    ...DEFAULT_SITE_SETTINGS,
    ...source,
    brand: { ...DEFAULT_SITE_SETTINGS.brand, ...source.brand },
    hero: { ...DEFAULT_SITE_SETTINGS.hero, ...source.hero },
    artist: { ...DEFAULT_SITE_SETTINGS.artist, ...source.artist },
    inquiry: { ...DEFAULT_SITE_SETTINGS.inquiry, ...source.inquiry },
    footer: {
      ...DEFAULT_SITE_SETTINGS.footer,
      ...source.footer,
      socialLinks: normaliseSocialLinks(source.footer),
    },
    theme: { ...DEFAULT_SITE_SETTINGS.theme, ...source.theme },
    media: {
      ...DEFAULT_SITE_SETTINGS.media,
      ...source.media,
      gallery:
        source.media &&
        typeof source.media === "object" &&
        source.media.gallery &&
        typeof source.media.gallery === "object" &&
        !Array.isArray(source.media.gallery)
          ? source.media.gallery
          : DEFAULT_SITE_SETTINGS.media.gallery,
    },
    services: Array.isArray(source.services)
      ? source.services
      : DEFAULT_SITE_SETTINGS.services,
    testimonials: Array.isArray(source.testimonials)
      ? source.testimonials
      : DEFAULT_SITE_SETTINGS.testimonials,
  };
}

function normaliseSocialLinks(
  footer: Partial<SiteSettings["footer"]> | undefined,
): SiteSettings["footer"]["socialLinks"] {
  if (Array.isArray(footer?.socialLinks)) {
    return footer.socialLinks
      .filter(
        (link): link is { label: string; url: string } =>
          Boolean(link) &&
          typeof link.label === "string" &&
          typeof link.url === "string",
      )
      .map((link) => ({ label: link.label.trim(), url: link.url.trim() }))
      .filter((link) => link.label && link.url);
  }
  return [
    ["Instagram", footer?.instagram],
    ["YouTube", footer?.youtube],
    ["Facebook", footer?.facebook],
  ]
    .filter(
      ([, url]): url is string =>
        typeof url === "string" && Boolean(url.trim()),
    )
    .map(([label, url]) => ({ label, url: url.trim() }));
}

export function safeHyperlink(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return ["https:", "http:", "mailto:", "tel:"].includes(url.protocol)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
