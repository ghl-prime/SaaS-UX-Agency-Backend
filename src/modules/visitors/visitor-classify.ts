/**
 * Visitor classification for the Visitors screen: what a user agent is
 * (device, browser, OS, or which bot) and where a visit came from.
 *
 * Hand-rolled on purpose. A UA library is large and updates constantly; the
 * screen only needs the broad strokes, and bots are the part worth being
 * precise about, which no general library keeps current anyway.
 */

export type DeviceType = 'mobile' | 'tablet' | 'desktop' | 'bot';
export type BotCategory = 'ai' | 'search' | 'social' | 'seo' | 'monitor' | 'other';
export type SourceType = 'direct' | 'search' | 'social' | 'ai' | 'referral' | 'email' | 'ads' | 'internal';

export interface UaInfo {
  device: DeviceType;
  browser: string;
  browserVersion: string;
  os: string;
  osVersion: string;
  isBot: boolean;
  botName: string;
  botCategory: BotCategory | '';
}

/** Known bots, most specific first. */
const BOTS: [RegExp, string, BotCategory][] = [
  // AI crawlers and assistants
  [/ChatGPT-User/i, 'ChatGPT (user browsing)', 'ai'],
  [/OAI-SearchBot/i, 'ChatGPT Search', 'ai'],
  [/GPTBot/i, 'OpenAI GPTBot', 'ai'],
  [/Claude-User/i, 'Claude (user browsing)', 'ai'],
  [/Claude-SearchBot/i, 'Claude Search', 'ai'],
  [/ClaudeBot|anthropic-ai|Claude-Web/i, 'Anthropic ClaudeBot', 'ai'],
  [/Perplexity-User/i, 'Perplexity (user browsing)', 'ai'],
  [/PerplexityBot/i, 'PerplexityBot', 'ai'],
  [/Gemini-Deep-Research/i, 'Gemini (user browsing)', 'ai'],
  [/Google-Extended|GoogleOther|Google-CloudVertexBot/i, 'Google AI (Gemini)', 'ai'],
  [/Applebot-Extended/i, 'Apple Intelligence', 'ai'],
  [/meta-externalfetcher/i, 'Meta AI (user browsing)', 'ai'],
  [/meta-externalagent|FacebookBot/i, 'Meta AI', 'ai'],
  [/Bytespider/i, 'ByteDance (TikTok AI)', 'ai'],
  [/CCBot/i, 'Common Crawl', 'ai'],
  [/Amazonbot/i, 'Amazonbot (Alexa)', 'ai'],
  [/cohere-ai|cohere-training/i, 'Cohere', 'ai'],
  [/MistralAI-User/i, 'Mistral AI', 'ai'],
  [/DuckAssistBot/i, 'DuckDuckGo AI', 'ai'],
  [/YouBot/i, 'You.com', 'ai'],
  [/DeepSeekBot/i, 'DeepSeek', 'ai'],
  [/GrokBot|xAI-Bot/i, 'Grok (xAI)', 'ai'],
  [/PhindBot/i, 'Phind', 'ai'],
  [/Kangaroo Bot/i, 'Kangaroo LLM', 'ai'],
  [/iaskspider/i, 'iAsk.ai', 'ai'],
  [/Diffbot/i, 'Diffbot', 'ai'],
  [/PetalBot/i, 'Huawei PetalBot', 'ai'],
  [/AI2Bot|Ai2Bot-Dolma/i, 'AI2', 'ai'],
  [/Timpibot|ImagesiftBot|omgili/i, 'AI data crawler', 'ai'],
  // Search engines
  [/Google-InspectionTool/i, 'Google Search Console', 'search'],
  [/Googlebot-Image/i, 'Googlebot Images', 'search'],
  [/Googlebot/i, 'Googlebot', 'search'],
  [/Storebot-Google|AdsBot-Google|Mediapartners-Google|APIs-Google/i, 'Google (ads/shopping)', 'search'],
  [/bingbot|BingPreview|msnbot/i, 'Bingbot', 'search'],
  [/DuckDuckBot/i, 'DuckDuckBot', 'search'],
  [/YandexBot|YandexImages/i, 'YandexBot', 'search'],
  [/Baiduspider/i, 'Baidu', 'search'],
  [/Applebot/i, 'Applebot', 'search'],
  [/Slurp/i, 'Yahoo Slurp', 'search'],
  [/SeznamBot/i, 'Seznam', 'search'],
  [/Qwantify|Qwantbot/i, 'Qwant', 'search'],
  [/Sogou/i, 'Sogou', 'search'],
  [/Yeti\//i, 'Naver', 'search'],
  // Social previews
  [/facebookexternalhit|Facebot/i, 'Facebook preview', 'social'],
  [/Twitterbot/i, 'X (Twitter) preview', 'social'],
  [/LinkedInBot/i, 'LinkedIn preview', 'social'],
  [/Pinterestbot|Pinterest\//i, 'Pinterest', 'social'],
  [/Slackbot|Slack-ImgProxy/i, 'Slack preview', 'social'],
  [/Discordbot/i, 'Discord preview', 'social'],
  [/WhatsApp/i, 'WhatsApp preview', 'social'],
  [/TelegramBot/i, 'Telegram preview', 'social'],
  [/redditbot/i, 'Reddit preview', 'social'],
  [/SkypeUriPreview/i, 'Skype preview', 'social'],
  [/Snapchat/i, 'Snapchat preview', 'social'],
  // SEO tools
  [/AhrefsBot|AhrefsSiteAudit/i, 'Ahrefs', 'seo'],
  [/SemrushBot|SiteAuditBot/i, 'Semrush', 'seo'],
  [/MJ12bot/i, 'Majestic', 'seo'],
  [/DotBot|rogerbot/i, 'Moz', 'seo'],
  [/Screaming Frog/i, 'Screaming Frog', 'seo'],
  [/serpstatbot/i, 'Serpstat', 'seo'],
  [/BLEXBot/i, 'BLEXBot', 'seo'],
  [/DataForSeoBot/i, 'DataForSEO', 'seo'],
  [/barkrowler/i, 'Babbar', 'seo'],
  // Monitoring and performance
  [/UptimeRobot/i, 'UptimeRobot', 'monitor'],
  [/Pingdom/i, 'Pingdom', 'monitor'],
  [/StatusCake/i, 'StatusCake', 'monitor'],
  [/Site24x7/i, 'Site24x7', 'monitor'],
  [/BetterUptime|Better Stack/i, 'Better Stack', 'monitor'],
  [/Chrome-Lighthouse|Lighthouse/i, 'Google Lighthouse', 'monitor'],
  [/PTST|WebPageTest/i, 'WebPageTest', 'monitor'],
  [/GTmetrix/i, 'GTmetrix', 'monitor'],
  [/vercel-(screenshot|favicon)/i, 'Vercel', 'monitor'],
];

const GENERIC_BOT =
  /bot\b|bot\/|crawler|crawl|spider|slurp|scrapy|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|axios\/|node-fetch|undici|headlesschrome|phantomjs|puppeteer|playwright|feedfetcher|preview|monitor/i;

export function parseUserAgent(ua: string, hints: { touch?: boolean; screenW?: number } = {}): UaInfo {
  const s = ua || '';
  for (const [re, name, category] of BOTS) {
    if (re.test(s)) return botInfo(name, category);
  }
  if (!s.trim() || GENERIC_BOT.test(s)) {
    const name = s.trim() ? genericBotName(s) : 'Unknown client (no user agent)';
    return botInfo(name, 'other');
  }

  let browser = 'Other';
  let browserVersion = '';
  const v = (re: RegExp) => s.match(re)?.[1] ?? '';
  if (/FBAN|FBAV|FB_IAB/i.test(s)) [browser, browserVersion] = ['Facebook app', v(/FBAV\/([\d.]+)/)];
  else if (/Instagram/i.test(s)) [browser, browserVersion] = ['Instagram app', v(/Instagram ([\d.]+)/)];
  else if (/TikTok|musical_ly|BytedanceWebview/i.test(s)) browser = 'TikTok app';
  else if (/LinkedInApp/i.test(s)) browser = 'LinkedIn app';
  else if (/Snapchat/i.test(s)) browser = 'Snapchat app';
  else if (/GSA\//.test(s)) [browser, browserVersion] = ['Google app', v(/GSA\/([\d.]+)/)];
  else if (/Edg(e|A|iOS)?\//.test(s)) [browser, browserVersion] = ['Edge', v(/Edg(?:e|A|iOS)?\/([\d.]+)/)];
  else if (/OPR\/|Opera/.test(s)) [browser, browserVersion] = ['Opera', v(/(?:OPR|Opera)\/([\d.]+)/)];
  else if (/SamsungBrowser/.test(s)) [browser, browserVersion] = ['Samsung Internet', v(/SamsungBrowser\/([\d.]+)/)];
  else if (/Brave/.test(s)) [browser, browserVersion] = ['Brave', v(/Chrome\/([\d.]+)/)];
  else if (/YaBrowser/.test(s)) [browser, browserVersion] = ['Yandex', v(/YaBrowser\/([\d.]+)/)];
  else if (/DuckDuckGo\//.test(s)) [browser, browserVersion] = ['DuckDuckGo', v(/DuckDuckGo\/([\d.]+)/)];
  else if (/CriOS\//.test(s)) [browser, browserVersion] = ['Chrome', v(/CriOS\/([\d.]+)/)];
  else if (/FxiOS\//.test(s)) [browser, browserVersion] = ['Firefox', v(/FxiOS\/([\d.]+)/)];
  else if (/Firefox\//.test(s)) [browser, browserVersion] = ['Firefox', v(/Firefox\/([\d.]+)/)];
  else if (/Chrome\/|Chromium\//.test(s)) [browser, browserVersion] = ['Chrome', v(/(?:Chrome|Chromium)\/([\d.]+)/)];
  else if (/Safari\//.test(s) && /Version\//.test(s)) [browser, browserVersion] = ['Safari', v(/Version\/([\d.]+)/)];
  else if (/MSIE|Trident\//.test(s)) [browser, browserVersion] = ['Internet Explorer', v(/(?:MSIE |rv:)([\d.]+)/)];
  browserVersion = browserVersion.split('.')[0] ?? '';

  let os = 'Other';
  let osVersion = '';
  if (/iPad/.test(s)) [os, osVersion] = ['iPadOS', v(/OS (\d+[_\d]*)/)];
  else if (/iPhone|iPod/.test(s)) [os, osVersion] = ['iOS', v(/OS (\d+[_\d]*)/)];
  else if (/Android/.test(s)) [os, osVersion] = ['Android', v(/Android ([\d.]+)/)];
  else if (/CrOS/.test(s)) os = 'ChromeOS';
  else if (/Windows NT/.test(s)) {
    const nt = v(/Windows NT ([\d.]+)/);
    [os, osVersion] = ['Windows', nt === '10.0' ? '10/11' : nt === '6.3' ? '8.1' : nt === '6.1' ? '7' : nt];
  } else if (/Mac OS X|Macintosh/.test(s)) [os, osVersion] = ['macOS', v(/Mac OS X (\d+[_\d]*)/)];
  else if (/Linux/.test(s)) os = 'Linux';
  osVersion = osVersion.replace(/_/g, '.').split('.').slice(0, 2).join('.');

  let device: DeviceType = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(s) || (/Android/.test(s) && !/Mobile/.test(s))) device = 'tablet';
  else if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(s)) device = 'mobile';
  // iPadOS asks for desktop sites with a Mac user agent; a Mac has no touch screen.
  if (device === 'desktop' && os === 'macOS' && hints.touch) {
    device = 'tablet';
    os = 'iPadOS';
  }
  if (device === 'desktop' && hints.touch && hints.screenW && hints.screenW < 600) device = 'mobile';

  return { device, browser, browserVersion, os, osVersion, isBot: false, botName: '', botCategory: '' };
}

function botInfo(name: string, category: BotCategory): UaInfo {
  return {
    device: 'bot',
    browser: '',
    browserVersion: '',
    os: '',
    osVersion: '',
    isBot: true,
    botName: name,
    botCategory: category,
  };
}

function genericBotName(ua: string): string {
  const named = ua.match(/([A-Za-z][\w.-]*(?:bot|crawler|spider))/i)?.[1];
  if (named) return named;
  const tool = ua.match(/^([\w.-]+)\//)?.[1];
  if (tool && !/^Mozilla$/i.test(tool)) return tool;
  if (/headless/i.test(ua)) return 'Headless browser';
  return 'Other bot';
}

/* ─────────────────────────────── sources ─────────────────────────────── */

const SOURCE_HOSTS: [RegExp, string, SourceType][] = [
  // AI assistants
  [/(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$|(^|\.)openai\.com$/, 'ChatGPT', 'ai'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity', 'ai'],
  [/(^|\.)gemini\.google\.com$|(^|\.)bard\.google\.com$/, 'Gemini', 'ai'],
  [/(^|\.)copilot\.microsoft\.com$|(^|\.)copilot\.cloud\.microsoft$/, 'Microsoft Copilot', 'ai'],
  [/(^|\.)claude\.ai$/, 'Claude', 'ai'],
  [/(^|\.)you\.com$/, 'You.com', 'ai'],
  [/(^|\.)phind\.com$/, 'Phind', 'ai'],
  [/(^|\.)poe\.com$/, 'Poe', 'ai'],
  [/(^|\.)deepseek\.com$/, 'DeepSeek', 'ai'],
  [/(^|\.)chat\.mistral\.ai$/, 'Mistral', 'ai'],
  [/(^|\.)meta\.ai$/, 'Meta AI', 'ai'],
  [/(^|\.)grok\.com$|(^|\.)x\.ai$/, 'Grok', 'ai'],
  [/(^|\.)kagi\.com$/, 'Kagi', 'search'],
  // Email (before search: mail.google.com is a Google host)
  [/^mail\.google\.com$|(^|\.)outlook\.(live|office|office365)\.com$|^mail\.yahoo\.com$|(^|\.)mail\.aol\.com$/, 'Email', 'email'],
  // Search engines
  [/(^|\.)google\.[a-z.]+$/, 'Google', 'search'],
  [/(^|\.)bing\.com$/, 'Bing', 'search'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo', 'search'],
  [/(^|\.)search\.yahoo\.com$|(^|\.)yahoo\.[a-z.]+$/, 'Yahoo', 'search'],
  [/(^|\.)yandex\.[a-z.]+$/, 'Yandex', 'search'],
  [/(^|\.)baidu\.com$/, 'Baidu', 'search'],
  [/(^|\.)ecosia\.org$/, 'Ecosia', 'search'],
  [/(^|\.)search\.brave\.com$/, 'Brave Search', 'search'],
  [/(^|\.)startpage\.com$/, 'Startpage', 'search'],
  [/(^|\.)qwant\.com$/, 'Qwant', 'search'],
  [/(^|\.)aol\.com$/, 'AOL', 'search'],
  // Social
  [/(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.me$/, 'Facebook', 'social'],
  [/(^|\.)instagram\.com$/, 'Instagram', 'social'],
  [/(^|\.)t\.co$|(^|\.)twitter\.com$|(^|\.)x\.com$/, 'X (Twitter)', 'social'],
  [/(^|\.)linkedin\.com$|(^|\.)lnkd\.in$/, 'LinkedIn', 'social'],
  [/(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$/, 'Pinterest', 'social'],
  [/(^|\.)reddit\.com$/, 'Reddit', 'social'],
  [/(^|\.)tiktok\.com$/, 'TikTok', 'social'],
  [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'YouTube', 'social'],
  [/(^|\.)nextdoor\.com$/, 'Nextdoor', 'social'],
  [/(^|\.)threads\.net$/, 'Threads', 'social'],
  [/(^|\.)snapchat\.com$/, 'Snapchat', 'social'],
  [/(^|\.)whatsapp\.com$|(^|\.)wa\.me$/, 'WhatsApp', 'social'],
  [/(^|\.)quora\.com$/, 'Quora', 'social'],
  [/(^|\.)dribbble\.com$/, 'Dribbble', 'social'],
  [/(^|\.)behance\.net$/, 'Behance', 'social'],
  [/(^|\.)medium\.com$/, 'Medium', 'social'],
  // Directories and reviews
  [/(^|\.)yelp\.[a-z.]+$/, 'Yelp', 'referral'],
  [/(^|\.)bbb\.org$/, 'BBB', 'referral'],
  [/(^|\.)clutch\.co$/, 'Clutch', 'referral'],
  [/(^|\.)goodfirms\.co$/, 'GoodFirms', 'referral'],
  [/(^|\.)designrush\.com$/, 'DesignRush', 'referral'],
  [/(^|\.)g2\.com$/, 'G2', 'referral'],
  [/(^|\.)trustpilot\.com$/, 'Trustpilot', 'referral'],
  [/(^|\.)producthunt\.com$/, 'Product Hunt', 'referral'],
  [/(^|\.)upwork\.com$/, 'Upwork', 'referral'],
  [/(^|\.)awwwards\.com$/, 'Awwwards', 'referral'],
  [/(^|\.)maps\.apple\.com$/, 'Apple Maps', 'referral'],
];

const UTM_SOURCES: [RegExp, string, SourceType][] = [
  [/^(google|adwords|gads)$/i, 'Google', 'search'],
  [/^(facebook|fb|meta)$/i, 'Facebook', 'social'],
  [/^(instagram|ig)$/i, 'Instagram', 'social'],
  [/^(bing|microsoft)$/i, 'Bing', 'search'],
  [/^(chatgpt\.com|chatgpt|openai)$/i, 'ChatGPT', 'ai'],
  [/^(perplexity)$/i, 'Perplexity', 'ai'],
  [/^(tiktok)$/i, 'TikTok', 'social'],
  [/^(youtube)$/i, 'YouTube', 'social'],
  [/^(linkedin)$/i, 'LinkedIn', 'social'],
  [/^(nextdoor)$/i, 'Nextdoor', 'social'],
  [/^(yelp)$/i, 'Yelp', 'referral'],
  [/^(gbp|gmb|google_business|googlemybusiness|google-business-profile)$/i, 'Google Business Profile', 'referral'],
  [/^(newsletter|email|mailchimp|klaviyo)$/i, 'Email', 'email'],
];

export interface SourceInput {
  referrer?: string;
  siteHost?: string;
  utmSource?: string;
  utmMedium?: string;
  /** Ad click ids present in the landing URL. */
  gclid?: boolean;
  fbclid?: boolean;
  msclkid?: boolean;
}

export interface SourceInfo {
  source: string;
  sourceType: SourceType;
  referrerHost: string;
}

export function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function titleCaseHost(host: string): string {
  const base = host.replace(/^(m|l|lm|mobile|www)\./, '');
  return base;
}

export function classifySource(input: SourceInput): SourceInfo {
  const referrerHost = hostOf(input.referrer);
  const site = (input.siteHost ?? '').replace(/^www\./, '').toLowerCase();
  const medium = (input.utmMedium ?? '').toLowerCase();
  const paid = /cpc|ppc|paid|ads?$|display|cpm|retarget/.test(medium);

  // Ad clicks carry an id even when the campaign has no UTM tags.
  if (input.gclid) return { source: 'Google Ads', sourceType: 'ads', referrerHost };
  if (input.msclkid) return { source: 'Microsoft Ads', sourceType: 'ads', referrerHost };

  if (input.utmSource) {
    const raw = input.utmSource.trim();
    const hit = UTM_SOURCES.find(([re]) => re.test(raw));
    const name = hit?.[1] ?? raw;
    if (paid) return { source: `${name} Ads`, sourceType: 'ads', referrerHost };
    if (medium === 'email') return { source: name, sourceType: 'email', referrerHost };
    if (hit) return { source: name, sourceType: hit[2], referrerHost };
    const fromHost = SOURCE_HOSTS.find(([re]) => re.test(raw.toLowerCase()));
    if (fromHost) return { source: fromHost[1], sourceType: fromHost[2], referrerHost };
    return { source: name, sourceType: 'referral', referrerHost };
  }
  if (input.fbclid && !referrerHost) return { source: 'Facebook', sourceType: 'social', referrerHost };

  if (!referrerHost) return { source: 'Direct', sourceType: 'direct', referrerHost };
  if (site && (referrerHost === site || referrerHost.endsWith(`.${site}`))) {
    return { source: 'Internal', sourceType: 'internal', referrerHost };
  }
  const hit = SOURCE_HOSTS.find(([re]) => re.test(referrerHost));
  if (hit) return { source: hit[1], sourceType: hit[2], referrerHost };
  if (/(^|\.)(android-app|ios-app)/.test(referrerHost)) return { source: referrerHost, sourceType: 'referral', referrerHost };
  return { source: titleCaseHost(referrerHost), sourceType: 'referral', referrerHost };
}

/* ─────────────────────────────── AI platforms ─────────────────────────────── */

/** Which AI product a bot name or a source belongs to. */
const AI_PLATFORMS: [RegExp, string][] = [
  [/ChatGPT|OpenAI|GPTBot/i, 'ChatGPT'],
  [/Claude|Anthropic/i, 'Claude'],
  [/Perplexity/i, 'Perplexity'],
  [/Gemini|Google AI|Bard/i, 'Gemini'],
  [/Copilot/i, 'Microsoft Copilot'],
  [/Meta AI/i, 'Meta AI'],
  [/Apple/i, 'Apple Intelligence'],
  [/Grok/i, 'Grok'],
  [/DeepSeek/i, 'DeepSeek'],
  [/Mistral/i, 'Mistral'],
  [/DuckDuckGo/i, 'DuckDuckGo AI'],
  [/You\.com/i, 'You.com'],
  [/Phind/i, 'Phind'],
  [/Poe/i, 'Poe'],
  [/ByteDance|TikTok/i, 'ByteDance'],
  [/Amazon/i, 'Amazon (Alexa)'],
  [/Cohere/i, 'Cohere'],
  [/Common Crawl/i, 'Common Crawl'],
];

export function aiPlatform(name: string): string {
  return AI_PLATFORMS.find(([re]) => re.test(name))?.[1] ?? 'Other AI';
}

export type AiPurpose = 'user' | 'search' | 'training';

/**
 * What an AI crawler visit means:
 *  - user:     a person asked the assistant something and it opened your page live;
 *  - search:   building the assistant's search index (how you get cited);
 *  - training: collecting text to train models.
 */
export function aiPurpose(botName: string): AiPurpose {
  if (/user browsing|^Mistral AI$|^DuckDuckGo AI$/i.test(botName)) return 'user';
  if (/Search|PerplexityBot|You\.com/i.test(botName)) return 'search';
  return 'training';
}
