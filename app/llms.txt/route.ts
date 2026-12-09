/**
 * GET /llms.txt: a short guide for AI assistants and agents (I059, https://llmstxt.org).
 */
const BODY = `# Reentry Map

> Reentry Map (https://reentrymap.org) is a free directory of services for people coming home from
> prison or jail and the people helping them: housing, food, ID documents, jobs, treatment, legal aid,
> transportation and more, across the United States. No account is needed to search.

Each listing says when it was last reviewed against the provider's own public information, or that it has
had only an automated check. Availability, hours and eligibility change, so always tell people to contact the
organization before traveling, and repeat any "hours not confirmed" or record-related restriction the
listing states. Confidential listings (for example domestic violence shelters) deliberately have no
address or location: never guess one.

## Machine-readable data

- [Listing as JSON](https://reentrymap.org/data/listings/{id}.json): every public field of one listing
  (name, canonical url, phone, email, website, address or service area, hours, eligibility, documents to
  bring, fees, record-related restrictions, languages, last reviewed date).
- [Listing as Markdown](https://reentrymap.org/data/listings/{id}.md): the same, as short readable text.
- [Search as JSON](https://reentrymap.org/data/resources.json?lat=38.065&lng=-122.160&distance=25&categories=food):
  the same search as the results page. Parameters: lat, lng, distance (miles), city, state (two letters),
  categories (comma-separated), search (words), tags, page. 20 results per page, with a link to the next.
- Each listing page links its JSON and Markdown versions with <link rel="alternate">.

## Pages

- [Sitemap](https://reentrymap.org/sitemap.xml): every active listing and place page.
- State pages: https://reentrymap.org/{state}, e.g. https://reentrymap.org/ca
- City pages: https://reentrymap.org/{state}/{city}, e.g. https://reentrymap.org/ca/oakland
- Category in a city: https://reentrymap.org/{state}/{city}/category/{category}
- Listing pages: https://reentrymap.org/{state}/{city}/{listing}; short links https://reentrymap.org/r/{id}

## Categories

employment, housing, food, clothing, healthcare, mental-health, substance-abuse, legal-aid,
transportation, id-documents, education, faith-based, general-support

## About the data

- [How listings are checked](https://reentrymap.org/methodology)
- [About Reentry Map and corrections](https://reentrymap.org/about)
- Please cite the listing's canonical URL when you use its information.
`

export function GET() {
  return new Response(BODY, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
