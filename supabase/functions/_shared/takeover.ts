// Finds names that somebody else may be able to take over. No network access here.
//
// Most of the page texts come from the templates of ProjectDiscovery (MIT licence,
// https://github.com/projectdiscovery/nuclei-templates, version 10.5.0). Unlike those
// templates, every rule here also needs an alias (CNAME) that leads to the service, so a
// page that only quotes such a text is not a finding.
import type { HttpResult } from "./detection.ts";
import type { DnsResult } from "./net.ts";

interface Service {
  name: string;
  /** The alias must be, or be below, one of these names. */
  aliases: string[];
  /** Or the name has one of these addresses, which belong to the service. */
  addresses?: string[];
  /** The page for an unclaimed name contains one of these texts. */
  texts?: string[];
  /** Or it has this header, with this text in it. */
  header?: [name: string, text: string];
}

const SERVICES: Service[] = [
  {
    name: "AWS S3",
    aliases: ["amazonaws.com"],
    texts: ["NoSuchBucket", "The specified bucket does not exist"],
  },
  {
    name: "Wasabi",
    aliases: ["wasabisys.com"],
    texts: ["NoSuchBucket", "The specified bucket does not exist"],
  },
  {
    name: "GitHub Pages",
    aliases: ["github.io"],
    // https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site
    addresses: ["185.199.108.153", "185.199.109.153", "185.199.110.153", "185.199.111.153"],
    texts: [
      "There isn't a GitHub Pages site here",
      "<title>Site not found &middot; GitHub Pages</title>",
    ],
  },
  { name: "Bitbucket", aliases: ["bitbucket.io"], texts: ["Repository not found"] },
  { name: "Read the Docs", aliases: ["readthedocs.io"], texts: ["unknown to Read the Docs"] },
  { name: "Surge", aliases: ["surge.sh"], texts: ["project not found"] },
  {
    name: "Heroku",
    aliases: ["herokuapp.com", "herokudns.com"],
    texts: ["no-such-app", "There is no app configured at that hostname"],
  },
  {
    name: "Azure",
    aliases: ["azurewebsites.net", "cloudapp.azure.com"],
    texts: ["404 Web Site not found"],
  },
  {
    name: "Pantheon",
    aliases: ["pantheon.io", "pantheonsite.io"],
    texts: ["404 error unknown site", "The gods are wise, but do not know of the site"],
  },
  { name: "Kinsta", aliases: ["kinsta.cloud"], texts: ["No Site For Domain"] },
  {
    name: "Clever Cloud",
    aliases: ["clever-cloud.com", "cleverapps.io"],
    texts: ["The application you're trying to access doesn't seem to exist"],
  },
  { name: "Fastly", aliases: ["fastly.net"], texts: ["Fastly error: unknown domain"] },
  {
    name: "Shopify",
    aliases: ["myshopify.com"],
    texts: ["Sorry, this shop is currently unavailable"],
  },
  {
    name: "Tumblr",
    aliases: ["tumblr.com"],
    texts: ["There's nothing here", "Whatever you were looking for"],
  },
  { name: "WordPress.com", aliases: ["wordpress.com"], texts: ["Do you want to register"] },
  {
    name: "Ghost",
    aliases: ["ghost.io"],
    texts: ["The thing you were looking for is no longer here"],
    header: ["location", "ghost.org"],
  },
  { name: "Hatena Blog", aliases: ["hatenablog.com"], texts: ["404 Blog is not found"] },
  { name: "Wix", aliases: ["wixdns.net"], texts: ["ConnectYourDomain Error | Wix.com"] },
  { name: "Framer", aliases: ["framer.app"], texts: ["Site Not Found | Framer"] },
  {
    name: "Strikingly",
    aliases: ["strikingly.com", "strikinglydns.com"],
    texts: ["But if you're looking to build your own website"],
  },
  {
    name: "Cargo",
    aliases: ["cargocollective.com", "cargo.site"],
    texts: [
      "If you're moving your domain away from Cargo you must make this configuration",
      '<div class="notfound">',
    ],
  },
  { name: "SmugMug", aliases: ["smugmug.com"], texts: ['{"text":"Page Not Found"'] },
  {
    name: "Big Cartel",
    aliases: ["bigcartel.com"],
    texts: ["<h1>Oops! We couldn&#8217;t find that page.</h1>"],
  },
  { name: "Worksites", aliases: ["worksites.net"], texts: ["Company Not Found"] },
  {
    name: "LaunchRock",
    aliases: ["launchrock.com"],
    texts: ["It looks like you may have taken a wrong turn somewhere. Don't worry"],
  },
  {
    name: "GetResponse",
    aliases: ["gr8.com", "getresponse.com"],
    texts: ["With GetResponse Landing Pages, lead generation has never been easier"],
  },
  {
    name: "Leadpages",
    aliases: ["leadpages.net"],
    texts: ["This page couldn't be found, so let's get you turned around!"],
  },
  { name: "ngrok", aliases: ["ngrok.io", "ngrok.app"], texts: ["ngrok.io not found"] },
  { name: "GitBook", aliases: ["gitbook.io", "gitbook.com"], texts: ["Domain not found"] },
  {
    name: "ReadMe",
    aliases: ["readme.io", "readmessl.com"],
    texts: ["Project doesnt exist... yet!"],
  },
  {
    name: "Help Scout",
    aliases: ["helpscoutdocs.com"],
    texts: ["No settings were found for this company:"],
  },
  {
    name: "Helpjuice",
    aliases: ["helpjuice.com"],
    texts: ["We could not find what you're looking for."],
  },
  { name: "Helprace", aliases: ["helprace.com"], texts: ["Alias not configured!"] },
  { name: "Help Docs", aliases: ["helpdocs.io"], texts: ["tried to access an account/page"] },
  {
    name: "Zendesk",
    aliases: ["zendesk.com"],
    texts: ["this help centre no longer exists", "Help Centre Closed", "Help Center Closed"],
  },
  {
    name: "Intercom",
    aliases: ["intercom.help"],
    texts: ["This page is reserved for artistic dogs."],
  },
  {
    name: "UserVoice",
    aliases: ["uservoice.com"],
    texts: ["This UserVoice subdomain is currently available!"],
  },
  {
    name: "Canny",
    aliases: ["canny.io"],
    texts: ["There is no such company. Did you enter the right URL?"],
  },
  { name: "Aha!", aliases: ["aha.io"], texts: ["There is no portal here ... sending you back"] },
  {
    name: "HubSpot",
    aliases: ["hubspot.net", "hs-sites.com"],
    texts: ["does not exist in our system"],
  },
  { name: "Teamwork", aliases: ["teamwork.com"], texts: ["Oops - We didn't find your site."] },
  {
    name: "YouTrack",
    aliases: ["myjetbrains.com", "youtrack.cloud"],
    texts: ["is not a registered InCloud YouTrack."],
  },
  {
    name: "Pingdom",
    aliases: ["pingdom.com"],
    texts: ["Public Report Not Activated", "This public report page has not been activated"],
  },
  {
    name: "Better Stack",
    aliases: ["betteruptime.com", "betterstack.com"],
    texts: ['You are being <a href="https://uptime.betterstack.com">redirected'],
    header: ["location", "https://uptime.betterstack.com"],
  },
  { name: "Gemfury", aliases: ["furyns.com"], header: ["location", "https://gemfury.com/404"] },
  {
    name: "Short.io",
    aliases: ["short.io"],
    texts: ["This domain is not configured on Short.io"],
  },
  { name: "redirect.pizza", aliases: ["redirect.pizza"], texts: ["Unable to redirect"] },
  {
    name: "Agile CRM",
    aliases: ["agilecrm.com"],
    texts: ["Sorry, this page is no longer available."],
  },
  {
    name: "Uberflip",
    aliases: ["uberflip.com"],
    texts: ["Non-hub domain, The URL you've accessed does not provide a hub."],
  },
  {
    name: "Wishpond",
    aliases: ["wishpond.com"],
    texts: ["https://www.wishpond.com/404?campaign=true"],
  },
  {
    name: "AfterShip",
    aliases: ["aftership.com"],
    texts: ['Oops.</h2><p class="text-muted text-tight">'],
  },
  {
    name: "Anima",
    aliases: ["animaapp.io"],
    texts: ["If this is your website and you've just created it, try refreshing in a minute"],
  },
  { name: "AnnounceKit", aliases: ["announcekit.app"], texts: ["Error 404 - AnnounceKit"] },
  { name: "Campaign Monitor", aliases: ["createsend.com"], texts: ["css.createsend1.com"] },
  { name: "Frontify", aliases: ["frontify.com"], texts: ["looks like you got lost"] },
  { name: "Mashery", aliases: ["mashery.com"], texts: ["Unrecognized domain"] },
  {
    name: "Pagewiz",
    aliases: ["pagewiz.com", "pagewiz.net"],
    texts: ["Start Your New Landing Page Now!"],
  },
  {
    name: "Proposify",
    aliases: ["proposify.com", "proposify.biz"],
    texts: ["mailto:support@proposify.biz"],
  },
  {
    name: "Simplebooklet",
    aliases: ["simplebooklet.com"],
    texts: ["We can't find this <a href=\"https://simplebooklet.com"],
  },
  {
    name: "SmartJobBoard",
    aliases: ["mysmartjobboard.com", "smartjobboard.com"],
    texts: ["Job Board Is Unavailable"],
  },
  {
    name: "Softr",
    aliases: ["softr.io", "softr.app"],
    texts: ["The application you were looking for was built on Softr"],
  },
  {
    name: "Squadcast",
    aliases: ["squadcast.com"],
    texts: ["seem to be an active status page associated with this URL"],
  },
  { name: "SurveySparrow", aliases: ["surveysparrow.com"], texts: ["Account not found."] },
  {
    name: "Tave",
    aliases: ["tave.com", "vsco.page"],
    texts: ["<h1>Error 404: Page Not Found</h1>"],
  },
  { name: "Uptime Robot", aliases: ["stats.uptimerobot.com"], texts: ["page not found"] },
  { name: "Wufoo", aliases: ["wufoo.com"], texts: ["Hmmm....something is not right."] },
];

// Here a customer picks a name, and a name that nobody uses does not exist in DNS.
const FREE_IF_MISSING: Record<string, string[]> = {
  Azure: [
    "azurewebsites.net",
    "cloudapp.net",
    "cloudapp.azure.com",
    "trafficmanager.net",
    "azureedge.net",
    "azurefd.net",
    "azure-api.net",
    "azurecontainer.io",
    "azurecr.io",
    "azurehdinsight.net",
    "blob.core.windows.net",
    "web.core.windows.net",
    "database.windows.net",
    "redis.cache.windows.net",
    "search.windows.net",
    "servicebus.windows.net",
  ],
  "AWS Elastic Beanstalk": ["elasticbeanstalk.com"],
};

export interface Takeover {
  vulnerable: boolean;
  service: string | null;
  /** What was seen, so that a reader can check it. Also set for an alias that leads nowhere. */
  evidence: string | null;
}

const below = (name: string, suffixes: string[]) =>
  suffixes.some((s) => name === s || name.endsWith("." + s));

/**
 * Reports a risk only with evidence for it. That a name points at a hosted service is
 * normal and is not a finding.
 *
 * @param unregistered The domain at the end of the chain, if it does not exist.
 */
export function detectTakeover(
  dns: Pick<DnsResult, "chain" | "dangling" | "ips">,
  page: Pick<HttpResult, "headers" | "body"> | null,
  unregistered: string | null = null
): Takeover {
  const last = dns.chain.at(-1);
  if (last && dns.dangling) {
    for (const [service, suffixes] of Object.entries(FREE_IF_MISSING)) {
      if (below(last, suffixes)) {
        return {
          vulnerable: true,
          service,
          evidence: `The alias leads to ${last}, which does not exist. Customers of this service choose such names.`,
        };
      }
    }
    if (unregistered) {
      return {
        vulnerable: true,
        service: "Unregistered domain",
        evidence: `The alias leads to ${last}, and the domain ${unregistered} does not exist in DNS.`,
      };
    }
    return {
      vulnerable: false,
      service: null,
      evidence: `The alias leads to ${last}, which does not exist. Remove the record if it is not used.`,
    };
  }

  if (page) {
    for (const { name, aliases, addresses = [], texts = [], header } of SERVICES) {
      const alias = dns.chain.find((hop) => below(hop, aliases));
      const address = dns.ips.find((ip) => addresses.includes(ip));
      if (!alias && !address) continue;
      const text = texts.find((t) => page.body.includes(t));
      const inHeader = header && page.headers.get(header[0])?.includes(header[1]);
      if (text || inHeader) {
        return {
          vulnerable: true,
          service: name,
          evidence: `The ${alias ? `alias leads to ${alias}` : `address ${address} belongs to the service`}, and the reply contains "${text ?? header![1]}".`,
        };
      }
    }
  }
  return { vulnerable: false, service: null, evidence: null };
}
