import { reprintPathKey, sameEvent } from "../src/lib/publications/event-dedupe";
import { sourceBadge } from "../src/lib/source-badge";

type Case = {
  name: string;
  a: Parameters<typeof sameEvent>[0];
  b: Parameters<typeof sameEvent>[0];
  want: boolean;
};

const cases: Case[] = [
  {
    name: "Bella Coola school-group reprints",
    a: {
      title: "UPDATE: Three school children, 1 adult injured in Bella Coola grizzly bear attack",
      summary: "A grizzly attacked a school group near Bella Coola on Oct. 12, injuring three children and one adult.",
      species: "bear",
      country: "CA",
      city: "Bella Coola",
      stateProvince: "BC",
    },
    b: {
      title: "Grizzly bear attacks Nuxalk Nation students, teachers in B.C.",
      summary: "A grizzly attacked Nuxalk Nation students and teachers near Bella Coola on Oct. 12.",
      species: "bear",
      country: "CA",
      city: "Winnipeg",
      stateProvince: "MB",
    },
    want: true,
  },
  {
    name: "Bella Coola follow-up vs elementary class wire",
    a: {
      title: "Pupils flee as grizzly attacks elementary class in B.C., injuring 11, some critically",
      summary: "A grizzly attacked an elementary class near Bella Coola on Oct. 12, injuring 11.",
      species: "bear",
      country: "CA",
      stateProvince: "MB",
    },
    b: {
      title: "Search continues for grizzly that attacked students, teachers at B.C. trail",
      summary: "Search continues for the Bella Coola / Nuxalk Nation grizzly that attacked students on Oct. 12.",
      species: "bear",
      country: "CA",
      stateProvince: "BC",
    },
    want: true,
  },
  {
    name: "Hay River girl reprints",
    a: {
      title: "Bear killed after attack seriously injures girl in Hay River",
      summary: "A girl was seriously injured in a bear attack in Hay River on June 3.",
      species: "bear",
      country: "CA",
      city: "Hay River",
      stateProvince: "NT",
    },
    b: {
      title: "Hay River couple fought off bear attacking girl with boots, statue of angel",
      summary: "A Hay River couple fought off a bear attacking a girl on June 3.",
      species: "bear",
      country: "CA",
      city: "Hay River",
      stateProvince: "NT",
    },
    want: true,
  },
  {
    name: "same path different Black Press hosts",
    a: {
      title: "Ladysmith man saves dog from cougar attack",
      species: "mountain_lion",
      country: "CA",
      urls: ["https://www.albernivalleynews.com/2018/09/10/ladysmith-man-saves-dog-from-cougar-attack-on-holland-creek-trail/"],
    },
    b: {
      title: "Ladysmith man saves dog from cougar attack on Holland Creek trail",
      species: "mountain_lion",
      country: "CA",
      urls: ["https://www.cowichanvalleycitizen.com/2018/09/10/ladysmith-man-saves-dog-from-cougar-attack-on-holland-creek-trail/"],
    },
    want: true,
  },
  {
    name: "do not merge Mayo fatal with Yukon dog-survivor",
    a: {
      title: "UPDATED: Woman, 10-month-old child dead after bear attack northeast of Mayo",
      species: "bear",
      country: "CA",
      city: "Mayo",
      stateProvince: "YT",
    },
    b: {
      title: "Yukon bear attack survivor believes her dog — and a hair clip — saved her life",
      species: "bear",
      country: "CA",
      city: "Whitehorse",
      stateProvince: "YT",
    },
    want: false,
  },
  {
    name: "do not merge Tulita musician with Hay River girl",
    a: {
      title: "Coroner confirms bear attack killed musician near Tulita",
      species: "bear",
      country: "CA",
      city: "Tulita",
      stateProvince: "NT",
    },
    b: {
      title: "Bear killed after attack seriously injures girl in Hay River",
      species: "bear",
      country: "CA",
      city: "Hay River",
      stateProvince: "NT",
    },
    want: false,
  },
  {
    name: "do not merge Weingarten year-precision cases",
    a: {
      title: "Black bear defense, Walker, LA (2010) — .40 S&W",
      occurredAt: "2010-01-01",
      species: "bear",
      country: "US",
      city: "Walker",
      stateProvince: "LA",
      sourceType: "ammoland",
    },
    b: {
      title: "Grizzly / brown bear defense, WY (2010) — .44 Magnum",
      occurredAt: "2010-01-01",
      species: "bear",
      country: "US",
      stateProvince: "WY",
      sourceType: "ammoland",
    },
    want: false,
  },
  {
    name: "do not merge different species",
    a: { title: "Cougar attack reported outside Squamish, B.C.", species: "mountain_lion", country: "CA" },
    b: { title: "Bear attack reported outside Squamish, B.C.", species: "bear", country: "CA" },
    want: false,
  },
  {
    name: "Hoaglin Gardiner vs Yellowstone follow-up",
    a: {
      title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
      summary: "Dawson Hoaglin, a 19-year-old college student, survived a grizzly attack while elk hunting near Gardiner, Montana, on Nov. 28.",
      species: "bear",
      country: "US",
      city: "Gardiner",
      stateProvince: "MT",
      occurredAt: "2026-11-28",
    },
    b: {
      title: "Grizzly mauled college student, 19, so severely that emergency call warned his 'face was torn off'",
      summary: "A 19-year-old was mauled by a grizzly near Yellowstone. Family of Dawson Hoaglin say he survived.",
      species: "bear",
      country: "US",
      city: "Yellowstone",
      stateProvince: "WY",
      occurredAt: "2026-12-01",
    },
    want: true,
  },
  {
    name: "Hoaglin vs generic teen Montana headline",
    a: {
      title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
      summary: "College student Dawson Hoaglin, 19, survived a grizzly attack while hunting near Gardiner, Montana, on Nov. 28.",
      species: "bear",
      country: "US",
      stateProvince: "MT",
      occurredAt: "2026-11-28",
    },
    b: {
      title: "Teen mauled by grizzly bear in Montana",
      summary: "A 19-year-old college student was elk hunting near Gardiner when a grizzly mauled him on Nov. 28.",
      species: "bear",
      country: "US",
      stateProvince: "MT",
      occurredAt: "2026-11-30",
    },
    want: true,
  },
  {
    name: "two different Montana bear attacks a week apart",
    a: {
      title: "Hiker injured in grizzly encounter on Glacier's Highline Trail",
      summary: "A hiker was injured when a grizzly charged on the Highline Trail in Glacier National Park.",
      species: "bear",
      country: "US",
      city: "Glacier",
      stateProvince: "MT",
      occurredAt: "2026-11-20",
    },
    b: {
      title: "Hunter mauled by grizzly near Bozeman, officials say",
      summary: "A hunter was mauled by a grizzly bear near Bozeman, Montana.",
      species: "bear",
      country: "US",
      city: "Bozeman",
      stateProvince: "MT",
      occurredAt: "2026-11-27",
    },
    want: false,
  },
  {
    name: "same-day near-identical titles",
    a: {
      title: "Local woman recovering from bear attack in Fort Frances",
      summary: "A woman is recovering from a bear attack in Fort Frances, Ontario, on June 2.",
      occurredAt: "2024-06-02",
      city: "Fort Frances",
      stateProvince: "ON",
      species: "bear",
      country: "CA",
    },
    b: {
      title: "Woman recovering from bear attack",
      summary: "Woman recovering from bear attack in Fort Frances after the June 2 mauling.",
      occurredAt: "2024-06-02",
      city: "Fort Frances",
      stateProvince: "ON",
      species: "bear",
      country: "CA",
    },
    want: true,
  },
  {
    name: "Durango bedroom vs South Fork tent stay separate",
    a: {
      title: "Bear attacks woman in her Durango bedroom",
      summary: "A black bear entered a home in Durango, Colorado, and attacked a woman in her bedroom.",
      species: "bear",
      country: "US",
      occurredAt: "2026-11-12",
    },
    b: {
      title: "Bear mauls camper in tent at South Fork campground",
      summary: "A camper was mauled inside a tent at a campground in South Fork, Colorado.",
      species: "bear",
      country: "US",
      occurredAt: "2026-11-12",
    },
    want: false,
  },
  {
    name: "Montana girl yard vs campground stay separate",
    a: {
      title: "Montana 3-year-old girl attacked by bear in her yard",
      summary: "A 3-year-old girl was attacked by a black bear in her yard in Montana on Aug. 10.",
      species: "bear",
      country: "US",
      occurredAt: "2026-08-10",
    },
    b: {
      title: "Bear attacks child in tent at Montana campground",
      summary: "A child was attacked by a bear in a tent at a Montana campground on Aug. 10.",
      species: "bear",
      country: "US",
      occurredAt: "2026-08-10",
    },
    want: false,
  },
  {
    name: "Vermont terror plot is not the Hoaglin attack",
    a: {
      title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
      summary: "Dawson Hoaglin survived a grizzly attack near Gardiner, Montana, on Nov. 28.",
      species: "bear",
      country: "US",
      occurredAt: "2026-11-28",
    },
    b: {
      title: "College student accused of mass terror plot released to Vermont family",
      summary: "A college student accused of a mass terror plot was released to family in Williston, Vermont.",
      country: "US",
      occurredAt: "2026-12-01",
    },
    want: false,
  },
  {
    name: "Hoaglin vs West Yellowstone 2023 fatal",
    a: {
      title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
      summary: "Dawson Hoaglin survived a grizzly attack near Gardiner, Montana, on Nov. 28, 2026.",
      species: "bear",
      country: "US",
      occurredAt: "2026-11-28",
    },
    b: {
      title: "Man killed in fatal grizzly attack near West Yellowstone",
      summary: "A man was killed in a fatal grizzly attack near West Yellowstone in July 2023.",
      species: "bear",
      country: "US",
      occurredAt: "2023-07-06",
    },
    want: false,
  },
  {
    name: "Hoaglin vs People follow-up",
    a: {
      title: "Family shares update on 19-year-old Dawson Hoaglin after severe bear attack near Gardiner",
      summary: "Dawson Hoaglin survived a Nov. 28 grizzly attack near Gardiner, Montana.",
      species: "bear",
      country: "US",
      occurredAt: "2026-11-28",
    },
    b: {
      title: "College student mauled by grizzly near Yellowstone survives",
      summary: "People: Dawson Hoaglin, a 19-year-old college student, survived a Nov. 28 grizzly attack while elk hunting near Gardiner, Montana.",
      species: "bear",
      country: "US",
      publishedAt: "2026-12-07",
    },
    want: true,
  },
  {
    name: "Estes Park elk different years",
    a: {
      title: "Estes Park woman injured in elk attack",
      summary: "An elk attacked a woman in Estes Park in 2011.",
      species: "elk",
      country: "US",
      occurredAt: "2011-07-04",
    },
    b: {
      title: "Elk knocks down visitor in Estes Park",
      summary: "An elk attack in Estes Park in 2024.",
      species: "elk",
      country: "US",
      occurredAt: "2024-07-04",
    },
    want: false,
  },
  {
    name: "Florida Glacier hiker vs fell 100 feet",
    a: {
      title: "Florida hiker killed in Glacier National Park bear attack",
      summary: "A Florida hiker was killed May 9 in Glacier National Park.",
      species: "bear",
      country: "US",
      occurredAt: "2026-05-09",
    },
    b: {
      title: "Florida man fell 100 feet after Glacier bear attack",
      summary: "The Florida man fell 100 feet in the May 9 Glacier National Park grizzly attack.",
      species: "bear",
      country: "US",
      occurredAt: "2026-05-09",
    },
    want: true,
  },
  {
    name: "Florida Glacier hiker vs Columbia Falls woman",
    a: {
      title: "Florida hiker killed in Glacier National Park bear attack",
      summary: "A Florida hiker was killed May 9 in Glacier National Park.",
      species: "bear",
      country: "US",
      occurredAt: "2026-05-09",
    },
    b: {
      title: "Columbia Falls woman injured in bear attack",
      summary: "A woman was injured by a bear in Columbia Falls on April 2.",
      species: "bear",
      country: "US",
      occurredAt: "2026-04-02",
    },
    want: false,
  },
];

let failed = 0;
for (const c of cases) {
  const got = sameEvent(c.a, c.b);
  if (got.match !== c.want) {
    failed += 1;
    console.error(`FAIL ${c.name} want=${c.want} got=${got.match} ${got.reason} score=${got.score.toFixed(2)}`);
  } else {
    console.log(`ok  ${c.name} -> ${got.match ? got.reason : "skip"} (${got.score.toFixed(2)})`);
  }
}

const pathA = reprintPathKey(
  "https://www.albernivalleynews.com/2018/09/10/ladysmith-man-saves-dog-from-cougar-attack-on-holland-creek-trail/",
);
const pathB = reprintPathKey(
  "https://www.cowichanvalleycitizen.com/2018/09/10/ladysmith-man-saves-dog-from-cougar-attack-on-holland-creek-trail/",
);
if (pathA !== pathB || !pathA) {
  failed += 1;
  console.error("FAIL reprint path keys should match");
} else {
  console.log("ok  reprint path keys match");
}

const badges = [
  sourceBadge({ sourceType: "ammoland" }).label === "Weingarten",
  sourceBadge({ sourceType: "news", publicationId: "pub1" }).label === "Local paper",
  sourceBadge({ sourceType: "news" }).label === "Google News",
  sourceBadge({ sourceType: "agency" }).label === "Agency",
];
if (badges.some((ok) => !ok)) {
  failed += 1;
  console.error("FAIL source badges", badges);
} else {
  console.log("ok  source badges");
}

if (failed) {
  console.error(`${failed} event-dedupe tests failed`);
  process.exit(1);
}
console.log(`All ${cases.length + 2} event-dedupe checks passed.`);
