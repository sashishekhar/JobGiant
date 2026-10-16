/**
 * Location tiers:
 *   A  remote and open to someone living in India
 *   B  India, hybrid
 *   C  India, onsite (or not stated)
 *   D  onsite abroad with visa sponsorship / relocation
 *   X  not eligible (remote limited to other countries, onsite abroad without sponsorship)
 *   null  can't tell from the data; the Claude review decides
 */

export type Tier = "A" | "B" | "C" | "D" | "X";

export interface LocationInput {
  locationRaw: string | null;
  workplaceType: string | null;
  locationRestrictions: string[];
  jdText: string;
}

const INDIA =
  /\b(india|bharat|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|new delhi|ncr|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|jaipur|kochi|trivandrum|thiruvananthapuram|indore|chandigarh|mohali|coimbatore|mysuru|mysore|bhubaneswar|nagpur|vadodara|surat|lucknow|visakhapatnam|vizag)\b/i;
const OPEN_TO_ALL = /\b(anywhere|worldwide|global(ly)?|apac|asia|asia[- ]pacific|all countries|any country)\b/i;
const OTHER_PLACES =
  /\b(us|usa|u\.s\.?|united states|americas?|north america|latam|latin america|canada|mexico|brazil|argentina|colombia|uk|u\.k\.|united kingdom|england|ireland|europe|european|eu|emea|germany|france|spain|portugal|italy|netherlands|poland|romania|sweden|norway|denmark|finland|switzerland|austria|belgium|czech|hungary|ukraine|israel|turkey|africa|nigeria|kenya|egypt|uae|dubai|saudi|qatar|singapore|japan|korea|china|hong kong|taiwan|philippines|vietnam|indonesia|malaysia|thailand|pakistan|bangladesh|sri lanka|australia|new zealand|[a-z .]+,\s*(ca|ny|wa|tx|ma|il|co|ga|nc|va|or|fl|nj|pa|az|ut|mn|md|oh|mi|tn|dc))\b/i;

// Phrases in a remote job's description that rule India out / in.
const REMOTE_EXCLUDES_INDIA =
  /\b((must|need to|required to) (be )?(reside|live|be located|be based|be authori[sz]ed to work) in (the )?(us|usa|united states|canada|uk|united kingdom|europe|eu)|authori[sz]ed to work in the (us|united states)|(us|u\.s\.) (citizens?|work authori[sz]ation) (only|required)|security clearance)\b/i;
const REMOTE_INCLUDES_INDIA = /\b(remote[^.]{0,40}\bindia\b|india[^.]{0,40}\bremote\b|work from anywhere|hire (globally|anywhere|worldwide))\b/i;

const SPONSORS_VISA =
  /\b(visa sponsorship (is )?(available|provided|offered)|(we|will|can) sponsor (your |a |the )?(work )?visa|relocation (assistance|support|package))\b/i;

export function classifyLocation(job: LocationInput): Tier | null {
  const loc = (job.locationRaw ?? "").trim();
  const remote = job.workplaceType === "remote" || /\b(remote|work from home|wfh)\b/i.test(loc);
  const hybrid = job.workplaceType === "hybrid" || /\bhybrid\b/i.test(loc);
  const inIndia = INDIA.test(loc);

  if (job.locationRestrictions.length) {
    return job.locationRestrictions.some((r) => INDIA.test(r) || OPEN_TO_ALL.test(r)) ? "A" : "X";
  }

  if (remote) {
    if (inIndia || OPEN_TO_ALL.test(loc)) return "A";
    if (OTHER_PLACES.test(loc.replace(/\b(remote|work from home|wfh)\b/gi, ""))) return "X";
    if (REMOTE_EXCLUDES_INDIA.test(job.jdText)) return "X";
    if (REMOTE_INCLUDES_INDIA.test(job.jdText) || OPEN_TO_ALL.test(job.jdText)) return "A";
    return null; // plain "Remote": the review checks the description
  }

  if (inIndia) {
    if (hybrid || /\bhybrid\b/i.test(job.jdText.slice(0, 3000))) return "B";
    return "C";
  }

  if (!loc) return null;
  return SPONSORS_VISA.test(job.jdText) ? "D" : "X";
}
