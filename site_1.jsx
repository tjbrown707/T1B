import "./src/order-console.css";
import FinanceDashboard from "./src/FinanceDashboard.jsx";
import { canAssignOrderLots, initialLotQuantities, validateLotQuantities } from "./src/data/lot-assignment.js";
import { needsOrderCopy } from "./src/data/packing-slip.js";
import { useState, useEffect, useRef, useCallback, useSyncExternalStore, lazy, Suspense } from "react";
import { Routes, Route, Navigate, Outlet, Link, useNavigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "./supabaseClient";
import { useProductAvailability } from "./src/useProductAvailability.js";
import { estimatedBackorderDate, formatShipDate } from "./src/data/backorders.js";
import { useAuth } from "./src/AuthContext.jsx";
import { dealerQuote, money, readDealerPending } from "./src/data/dealers.js";
import { loginUrl, safeReturnPath, requiresLogin } from "./src/data/access.js";
import { getOrderAppState, subscribeOrderApp, isOrderAppLocation, syncOrderAppMetadata, installOrderApp, loadOrderAppUpdate } from "./src/order-app.js";
import OrderAlerts from "./src/OrderAlerts.jsx";

// ─── Data ────────────────────────────────────────────────────────────────────
// The catalog, the lab summaries and the article metadata are plain data and
// now live in src/data/ so the build can import the very same values the app
// renders — see scripts/generate-seo-assets.js and scripts/prerender.js. Only
// the article bodies (JSX) stayed behind in this file.
import { PRODUCTS } from "./src/data/catalog.js";
import { LAB_RESULTS } from "./src/data/lab-results.js";
import { ARTICLE_META } from "./src/data/articles.js";
import { SITE_DOMAIN, SITE_NAME, CONTACT_EMAIL, DEFAULT_TITLE, TITLE_SUFFIX } from "./src/data/site.js";
import {
  routeMeta,
  productMeta,
  articleMeta,
  canonicalUrl,
  isPublished,
  productImageAlt,
  PRODUCT_IMAGE_WIDTH,
  PRODUCT_IMAGE_HEIGHT,
  RESEARCH_LIBRARY_ENABLED,
  PRODUCT_REFERENCES_ENABLED,
} from "./src/data/routes.js";
import { productGraph, articleGraph } from "./src/data/structured-data.js";

// The thirteen article bodies are about a fifth of the application by weight
// and are only ever needed on /research/:slug. Loading them lazily keeps them
// out of the bundle that the homepage, the catalog and the checkout download.
const ArticleBody = RESEARCH_LIBRARY_ENABLED
  ? lazy(() => import("./src/ArticleBody.jsx"))
  : null;
import {
  SITEWIDE_SALE,
  isSaleActive,
  applySale,
  catalogPrices,
  formatSaleEndDate,
} from "./src/data/pricing.js";
import { getLabResults, isLabResultWithheld } from "./src/data/lab-integrity.js";
import { readStoredCart, clampQuantity, MAX_CART_QUANTITY } from "./src/data/cart.js";
import TurnstileField from "./src/TurnstileField.jsx";
import { openCookieSettings } from "./src/cookie-settings.js";
import {
  lineUnitPrice,
  orderTotals,
  FREE_SHIPPING_THRESHOLD,
  isShippingDiscountCode,
} from "./src/data/order-totals.js";
import {
  CHECKOUT_PAYMENT_METHODS,
  FULFILLMENT_METHODS,
  ORDER_STATUS_OPTIONS,
  PAYMENT_RECEIVED_OPTIONS,
  canCancelUnpaidOrder,
  canCompleteLocalHandoff,
  canConfirmPayment,
  fulfillmentMethodChangeBlock,
  canReopenCancelledOrder,
  hasOrderManagerRole,
  isLocalHandoff,
  isPrecountedOrder,
  nextFulfillmentAction,
  checkoutPaymentMethodLabel,
} from "./src/data/order-management.js";
import {
  DEFAULT_PARCEL,
  canPrintFulfillment,
  formatLotLabel,
  inventoryDashboardTotals,
  inventoryProductTotals,
  inventoryRetailValue,
  orderHasProvisionalLots,
} from "./src/data/inventory.js";

// ─── Molecular Profiles (per compound) ────────────────────────────────────────
const MOLECULAR_PROFILES = {
  "BPC-157": {
    type: "Synthetic pentadecapeptide (Body Protection Compound)",
    aminoAcids: "15 — Gly-Glu-Pro-Pro-Pro-Gly-Lys-Pro-Ala-Asp-Asp-Ala-Gly-Leu-Val",
    molecularWeight: "1,419.55 g/mol",
    casNumber: "137525-51-0",
    molecularFormula: "C₆₂H₉₈N₁₆O₂₂",
    modification: "Free peptide (acetate salt form for storage)",
    pubchemCID: "9941957",
  },
  "GLP-3RT": {
    type: "Triple incretin receptor agonist (GLP-1 / GIP / Glucagon)",
    aminoAcids: "39 (modified GLP-1 backbone with Aib & α-Me-Leu substitutions)",
    molecularWeight: "4,894.58 g/mol",
    casNumber: "2381089-83-2",
    molecularFormula: "C₂₂₈H₃₅₀N₄₈O₆₆",
    modification: "C20 diacid fatty-acid acylation via γ-Glu-AEEA linker on Lys17",
    pubchemCID: "162363932",
  },
  "Tesamorelin": {
    type: "Synthetic growth hormone-releasing factor (GRF) analogue",
    aminoAcids: "44 (human GRF 1-44 sequence)",
    molecularWeight: "5,135.9 g/mol",
    casNumber: "218949-48-5",
    molecularFormula: "C₂₂₁H₃₆₆N₇₂O₆₇S",
    modification: "trans-3-hexenoyl group on N-terminal tyrosine",
    pubchemCID: "16159350",
  },
  "CJC-1295 / Ipamorelin": {
    type: "Blend — CJC-1295 (Mod GRF 1-29, growth hormone secretagogue) + Ipamorelin (selective ghrelin receptor agonist)",
    aminoAcids: "29 (CJC-1295) + 5 (Ipamorelin)",
    molecularWeight: "3,367.9 g/mol (CJC-1295) + 711.85 g/mol (Ipamorelin)",
    casNumber: "446036-97-1 (CJC-1295) · 170851-70-4 (Ipamorelin)",
    molecularFormula: "C₁₅₂H₂₅₂N₄₄O₄₂ + C₃₈H₄₉N₉O₅",
    modification: "Combined non-DAC formulation, equimolar dosing",
  },
  "TB-500": {
    type: "Synthetic N-acetylated active fragment of Thymosin β4 (residues 17–23) — actin-binding heptapeptide",
    aminoAcids: "7 — Ac-Leu-Lys-Lys-Thr-Glu-Thr-Gln",
    molecularWeight: "889.0 g/mol",
    casNumber: "77591-33-4",
    molecularFormula: "C₃₇H₆₂N₁₀O₁₄",
    modification: "N-terminal acetylation",
  },
  "Epitalon": {
    type: "Synthetic tetrapeptide (synthetic Epithalamin from pineal gland)",
    aminoAcids: "4 — Ala-Glu-Asp-Gly (AEDG)",
    molecularWeight: "390.35 g/mol",
    casNumber: "307297-39-8",
    molecularFormula: "C₁₄H₂₂N₄O₉",
    modification: "Free peptide",
    pubchemCID: "219042",
  },
  "GHK-Cu": {
    type: "Copper-binding tripeptide complex (Copper Tripeptide-1)",
    aminoAcids: "3 — Gly-His-Lys",
    molecularWeight: "403.9 g/mol (Cu²⁺ complex)",
    casNumber: "49557-75-7",
    molecularFormula: "C₁₄H₂₂CuN₆O₄",
    modification: "Coordinated with Cu²⁺ ion",
    pubchemCID: "73587",
  },
  "SS-31": {
    type: "Mitochondria-targeted tetrapeptide (also known as Elamipretide / Bendavia / MTP-131)",
    aminoAcids: "4 — D-Arg-Dmt-Lys-Phe-NH₂ (Dmt = 2',6'-dimethyltyrosine)",
    molecularWeight: "639.78 g/mol",
    casNumber: "736992-21-5",
    molecularFormula: "C₃₂H₄₉N₉O₅",
    modification: "C-terminal amidation; cationic-aromatic alternating motif binds cardiolipin",
    pubchemCID: "16124497",
  },
  "Ipamorelin": {
    type: "Selective growth hormone secretagogue (ghrelin receptor agonist)",
    aminoAcids: "5 — Aib-His-D-2-Nal-D-Phe-Lys-NH₂",
    molecularWeight: "711.85 g/mol",
    casNumber: "170851-70-4",
    molecularFormula: "C₃₈H₄₉N₉O₅",
    modification: "C-terminal amidation; Aib = 2-aminoisobutyric acid",
    pubchemCID: "9831659",
  },
  "Kisspeptin": {
    type: "C-terminal decapeptide of human metastin / KISS1 gene product",
    aminoAcids: "10 — Tyr-Asn-Trp-Asn-Ser-Phe-Gly-Leu-Arg-Phe-NH₂",
    molecularWeight: "1,302.4 g/mol",
    casNumber: "374675-21-5",
    molecularFormula: "C₆₃H₈₃N₁₇O₁₄",
    modification: "C-terminal amidation",
    pubchemCID: "11953861",
  },
  "MOTS-c": {
    type: "Mitochondrial-derived peptide (encoded by mitochondrial MT-RNR1 gene)",
    aminoAcids: "16 — Met-Arg-Trp-Gln-Glu-Met-Gly-Tyr-Ile-Phe-Tyr-Pro-Arg-Lys-Leu-Arg",
    molecularWeight: "2,174.6 g/mol",
    casNumber: "1627580-64-6",
    molecularFormula: "C₁₀₁H₁₅₂N₂₈O₂₂S₂",
    modification: "Free peptide; activates AMPK pathway",
    pubchemCID: "118767809",
  },
  "Selank": {
    type: "Synthetic anxiolytic / nootropic heptapeptide (Tuftsin analogue)",
    aminoAcids: "7 — Thr-Lys-Pro-Arg-Pro-Gly-Pro",
    molecularWeight: "751.87 g/mol",
    casNumber: "129954-34-3",
    molecularFormula: "C₃₃H₅₇N₁₁O₉",
    modification: "Free peptide; Pro-Gly-Pro C-terminal extension stabilises Tuftsin",
    pubchemCID: "11765637",
  },
  "Semax": {
    type: "Synthetic ACTH(4-10) analogue with C-terminal Pro-Gly-Pro tail (nootropic)",
    aminoAcids: "7 — Met-Glu-His-Phe-Pro-Gly-Pro",
    molecularWeight: "813.92 g/mol",
    casNumber: "80714-61-0",
    molecularFormula: "C₃₇H₅₁N₉O₁₀S",
    modification: "Pro-Gly-Pro C-terminal extension for proteolytic stability",
    pubchemCID: "11765643",
  },
  "MT-1": {
    type: "Linear synthetic α-MSH analogue (Afamelanotide) — MC1R agonist",
    aminoAcids: "13 — Ac-Ser-Tyr-Ser-Nle-Glu-His-D-Phe-Arg-Trp-Gly-Lys-Pro-Val-NH₂",
    molecularWeight: "1,646.85 g/mol",
    casNumber: "75921-69-6",
    molecularFormula: "C₇₈H₁₁₁N₂₁O₁₉",
    modification: "N-terminal acetylation, C-terminal amidation, Nle (norleucine) at position 4",
    pubchemCID: "16154950",
  },
  "MT-2": {
    type: "Cyclic synthetic α-MSH analogue — MC3R / MC4R full agonist",
    aminoAcids: "7 — Ac-Nle-c[Asp-His-D-Phe-Arg-Trp-Lys]-NH₂ (cyclic lactam)",
    molecularWeight: "1,024.18 g/mol",
    casNumber: "121062-08-6",
    molecularFormula: "C₅₀H₆₉N₁₅O₉",
    modification: "Cyclic lactam between Asp and Lys side-chains; N-Ac, C-NH₂",
    pubchemCID: "16154980",
  },
  "Thymosin Alpha 1": {
    type: "Synthetic 28-amino-acid immunomodulating peptide (Thymalfasin)",
    aminoAcids: "28 — Ac-Ser-Asp-Ala-Ala-Val-Asp-Thr-Ser-Ser-Glu-Ile-Thr-Thr-Lys-Asp-Leu-Lys-Glu-Lys-Lys-Glu-Val-Val-Glu-Glu-Ala-Glu-Asn",
    molecularWeight: "3,108.28 g/mol",
    casNumber: "62304-98-7",
    molecularFormula: "C₁₂₉H₂₁₅N₃₃O₅₅",
    modification: "N-terminal acetylation; enhances Th1 immune response",
    pubchemCID: "16130571",
  },
  "IGF-1 LR3": {
    type: "Synthetic Long R3 IGF-1 analogue (Insulin-like Growth Factor-1, Long Arg³)",
    aminoAcids: "83 (13-residue N-terminal extension + IGF-1 backbone with Arg substitution at position 3)",
    molecularWeight: "9,117.5 g/mol",
    casNumber: "946870-92-4",
    molecularFormula: "C₄₀₀H₆₂₅N₁₁₁O₁₁₅S₉",
    modification: "13-aa N-terminal extension; Glu3 → Arg3 substitution (low IGFBP affinity, ~3× more potent than IGF-1)",
  },
  "KPV": {
    type: "C-terminal tripeptide fragment of α-MSH (anti-inflammatory, non-pigmenting)",
    aminoAcids: "3 — Lys-Pro-Val",
    molecularWeight: "342.44 g/mol",
    casNumber: "67727-97-3",
    molecularFormula: "C₁₆H₃₀N₄O₄",
    modification: "Free peptide; does not bind melanocortin receptors",
    pubchemCID: "125672",
  },
  "NAD+": {
    type: "Pyridine nucleotide coenzyme (not a peptide) — electron carrier in cellular metabolism",
    aminoAcids: null,
    molecularWeight: "663.43 g/mol",
    casNumber: "53-84-9",
    molecularFormula: "C₂₁H₂₇N₇O₁₄P₂",
    modification: "Ribosylnicotinamide-5′-diphosphate coupled to adenosine-5′-phosphate",
    pubchemCID: "5893",
  },
  "HCG": {
    type: "Glycoprotein hormone (not a single peptide) — heterodimer of α and β subunits",
    aminoAcids: "237 total — α subunit (92 aa) + β subunit (145 aa)",
    molecularWeight: "~36,700 Da (36.7 kDa); 25–40% carbohydrate by mass",
    casNumber: "9002-61-3",
    molecularFormula: null,
    modification: "Heavily glycosylated; α subunit identical to LH/FSH/TSH α",
  },
  "GLOW": {
    type: "Multi-target tissue repair and regeneration blend",
    totalContent: "70 mg/vial",
    form: "Lyophilized blend",
    components: [
      { name: "BPC-157", dose: "10 mg", role: "Gastric pentadecapeptide — gut and joint repair" },
      { name: "GHK-Cu", dose: "50 mg", role: "Copper tripeptide — skin, collagen, anti-inflammatory" },
      { name: "TB-500", dose: "10 mg", role: "Thymosin β4 fragment — actin binding, wound healing" },
    ],
  },
  "KLOW": {
    type: "Multi-target tissue repair, regeneration & anti-inflammatory blend",
    totalContent: "80 mg/vial",
    form: "Lyophilized blend",
    components: [
      { name: "BPC-157", dose: "10 mg", role: "Gastric pentadecapeptide — gut and joint repair" },
      { name: "GHK-Cu", dose: "50 mg", role: "Copper tripeptide — skin, collagen, anti-inflammatory" },
      { name: "TB-500", dose: "10 mg", role: "Thymosin β4 fragment — actin binding, wound healing" },
      { name: "KPV", dose: "10 mg", role: "α-MSH tripeptide — anti-inflammatory" },
    ],
  },
};

// ─── Research References (per compound) ───────────────────────────────────────
const REFERENCES = {
  "BPC-157": [
    { journal: "PHARMACEUTICALS", title: "Multifunctionality and Possible Medical Application of the BPC 157 Peptide — Literature and Patent Review", year: 2025, identifier: "PMC11859134", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11859134/" },
    { journal: "PHARMACEUTICS", title: "BPC-157 as an Investigational Peptide Therapeutic: Biopharmaceutical Challenges, Formulation Strategies, and Translational Development Barriers", year: 2025, identifier: "DOI: 10.3390/pharmaceutics18050625", url: "https://doi.org/10.3390/pharmaceutics18050625" },
    { journal: "FRONT PHARMACOL", title: "Stable Gastric Pentadecapeptide BPC 157 and Wound Healing", year: 2021, identifier: "PMID: 34267654", authors: "Seiwerth S et al.", url: "https://pubmed.ncbi.nlm.nih.gov/34267654/" },
    { journal: "INFLAMMOPHARMACOLOGY", title: "Concerning BPC-157, a natural pentadecapeptide, that acts as a cytoprotectant and is believed to protect the gastro-intestinal tract", year: 2025, identifier: "PMID: 40759852", authors: "Whitehouse M", url: "https://pubmed.ncbi.nlm.nih.gov/40759852/" },
    { journal: "MEDICINA (KAUNAS)", title: "Protective Effects of BPC 157 on Liver, Kidney, and Lung Distant Organ Damage in Rats with Experimental Lower-Extremity Ischemia-Reperfusion Injury", year: 2025, identifier: "PMC11857380", authors: "Demirtaş H et al.", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11857380/" },
    { journal: "PUBCHEM", title: "BPC-157 — CID 9941957", identifier: "CID 9941957", url: "https://pubchem.ncbi.nlm.nih.gov/compound/9941957" },
  ],
  "GLP-3RT": [
    { journal: "NEW ENGLAND JOURNAL OF MEDICINE", title: "Coadministered Retatrutide and Semaglutide in Adults with Overweight or Obesity", year: 2025, identifier: "DOI: 10.1056/NEJMoa2502081", authors: "Garvey WT et al.", url: "https://www.nejm.org/doi/10.1056/NEJMoa2502081" },
    { journal: "NEW ENGLAND JOURNAL OF MEDICINE", title: "Triple–Hormone-Receptor Agonist Retatrutide for Obesity — A Phase 2 Trial", year: 2023, identifier: "DOI: 10.1056/NEJMoa2301972", authors: "Jastreboff AM et al.", url: "https://www.nejm.org/doi/10.1056/NEJMoa2301972" },
    { journal: "THE LANCET", title: "Retatrutide, a GIP/GLP-1/glucagon receptor agonist, for people with type 2 diabetes: a randomised, double-blind, placebo and active-controlled, phase 2 trial", year: 2023, identifier: "DOI: 10.1016/S0140-6736(23)01053-X", authors: "Rosenstock J et al.", url: "https://www.thelancet.com/journals/lancet/article/PIIS0140-6736(23)01053-X/fulltext" },
    { journal: "WIKIPEDIA", title: "Retatrutide", url: "https://en.wikipedia.org/wiki/Retatrutide" },
    { journal: "PUBCHEM", title: "Retatrutide — CID 162363932", identifier: "CID 162363932", url: "https://pubchem.ncbi.nlm.nih.gov/compound/162363932" },
  ],
  "Tesamorelin": [
    { journal: "NEW ENGLAND JOURNAL OF MEDICINE", title: "Effects of Tesamorelin (TH9507), a Growth Hormone-Releasing Factor Analog, in HIV-Infected Patients with Excess Abdominal Fat", year: 2007, identifier: "DOI: 10.1056/NEJMoa073538", authors: "Falutz J et al.", url: "https://www.nejm.org/doi/10.1056/NEJMoa073538" },
    { journal: "AIDS", title: "Long-term safety and effects of tesamorelin, a growth hormone-releasing factor analogue, in HIV patients with abdominal fat accumulation", year: 2008, identifier: "PMID: 18690162", authors: "Falutz J et al.", url: "https://pubmed.ncbi.nlm.nih.gov/18690162/" },
    { journal: "WIKIPEDIA", title: "Tesamorelin", url: "https://en.wikipedia.org/wiki/Tesamorelin" },
    { journal: "PUBCHEM", title: "Tesamorelin Acetate — CID 16159350", identifier: "CID 16159350", url: "https://pubchem.ncbi.nlm.nih.gov/compound/16159350" },
  ],
  "CJC-1295 / Ipamorelin": [
    { journal: "J CLIN ENDOCRINOL METAB", title: "Sustained effects of CJC-1295, a long-acting growth hormone-releasing hormone analog, on growth hormone and insulin-like growth factor I in healthy adults", year: 2006, identifier: "PMID: 16352683", authors: "Teichman SL et al.", url: "https://pubmed.ncbi.nlm.nih.gov/16352683/" },
    { journal: "EUR J ENDOCRINOL", title: "Ipamorelin, the first selective growth hormone secretagogue", year: 1998, identifier: "PMID: 9849822", authors: "Raun K et al.", url: "https://pubmed.ncbi.nlm.nih.gov/9849822/" },
    { journal: "WIKIPEDIA", title: "CJC-1295", url: "https://en.wikipedia.org/wiki/CJC-1295" },
    { journal: "WIKIPEDIA", title: "Ipamorelin", url: "https://en.wikipedia.org/wiki/Ipamorelin" },
  ],
  "TB-500": [
    { journal: "EXPERT OPIN BIOL THER", title: "Thymosin β4: a multi-functional regenerative peptide. Basic properties and clinical applications", year: 2012, identifier: "PMID: 22074294", authors: "Goldstein AL, Hannappel E, Sosne G, Kleinman HK", url: "https://pubmed.ncbi.nlm.nih.gov/22074294/" },
    { journal: "ANN N Y ACAD SCI", title: "A randomized, placebo-controlled, single and multiple dose study of intravenous thymosin β4 in healthy volunteers", year: 2010, identifier: "PMID: 20536472", authors: "Ruff D, Crockford D, Girardi G, Zhang Y", url: "https://pubmed.ncbi.nlm.nih.gov/20536472/" },
    { journal: "WIKIPEDIA", title: "TB-500", url: "https://en.wikipedia.org/wiki/TB-500" },
  ],
  "Epitalon": [
    { journal: "NEUROENDOCRINOL LETT", title: "Synthetic tetrapeptide epitalon restores disturbed neuroendocrine regulation in senescent monkeys", year: 2001, identifier: "PMID: 11524632", authors: "Khavinson V, Goncharova N, Lapin B", url: "https://pubmed.ncbi.nlm.nih.gov/11524632/" },
    { journal: "BULL EXP BIOL MED", title: "Epithalon peptide induces telomerase activity and telomere elongation in human somatic cells", year: 2003, identifier: "PMID: 12937682", authors: "Khavinson VKh, Bondarev IE, Butyugov AA", url: "https://pubmed.ncbi.nlm.nih.gov/12937682/" },
    { journal: "PUBCHEM", title: "Epithalon — CID 219042", identifier: "CID 219042", url: "https://pubchem.ncbi.nlm.nih.gov/compound/219042" },
  ],
  "GHK-Cu": [
    { journal: "COSMETICS", title: "GHK-Cu may Prevent Oxidative Stress in Skin by Regulating Copper and Modifying Expression of Numerous Antioxidant Genes", year: 2015, identifier: "DOI: 10.3390/cosmetics2030236", authors: "Pickart L, Vasquez-Soltero JM, Margolina A", url: "https://doi.org/10.3390/cosmetics2030236" },
    { journal: "BRAIN SCI", title: "The Effect of the Human Peptide GHK on Gene Expression Relevant to Nervous System Function and Cognitive Decline", year: 2017, identifier: "PMID: 28212278", authors: "Pickart L, Vasquez-Soltero JM, Margolina A", url: "https://pubmed.ncbi.nlm.nih.gov/28212278/" },
    { journal: "WIKIPEDIA", title: "Copper peptide GHK-Cu", url: "https://en.wikipedia.org/wiki/Copper_peptide_GHK-Cu" },
    { journal: "PUBCHEM", title: "GHK-Cu Copper Tripeptide — CID 73587", identifier: "CID 73587", url: "https://pubchem.ncbi.nlm.nih.gov/compound/73587" },
  ],
  "SS-31": [
    { journal: "FDA NEWS RELEASE", title: "FDA approves Elamipretide (SS-31) for Barth syndrome", year: 2025, identifier: "Approved September 2025", url: "https://www.fda.gov/drugs/news-events-human-drugs/fda-approves-first-treatment-barth-syndrome" },
    { journal: "BR J PHARMACOL", title: "First-in-class cardiolipin-protective compound as a therapeutic agent to restore mitochondrial bioenergetics", year: 2014, identifier: "PMID: 24117165", authors: "Szeto HH", url: "https://pubmed.ncbi.nlm.nih.gov/24117165/" },
    { journal: "WIKIPEDIA", title: "Elamipretide", url: "https://en.wikipedia.org/wiki/Elamipretide" },
    { journal: "PUBCHEM", title: "Elamipretide — CID 16124497", identifier: "CID 16124497", url: "https://pubchem.ncbi.nlm.nih.gov/compound/16124497" },
  ],
  "Ipamorelin": [
    { journal: "EUR J ENDOCRINOL", title: "Ipamorelin, the first selective growth hormone secretagogue", year: 1998, identifier: "PMID: 9849822", authors: "Raun K et al.", url: "https://pubmed.ncbi.nlm.nih.gov/9849822/" },
    { journal: "WIKIPEDIA", title: "Ipamorelin", url: "https://en.wikipedia.org/wiki/Ipamorelin" },
    { journal: "PUBCHEM", title: "Ipamorelin — CID 9831659", identifier: "CID 9831659", url: "https://pubchem.ncbi.nlm.nih.gov/compound/9831659" },
  ],
  "Kisspeptin": [
    { journal: "J CLIN ENDOCRINOL METAB", title: "Exogenous kisspeptin administration as a probe of GnRH neuronal function in patients with idiopathic hypogonadotropic hypogonadism", year: 2014, identifier: "PMID: 25226293", authors: "Chan YM et al.", url: "https://pubmed.ncbi.nlm.nih.gov/25226293/" },
    { journal: "PHYSIOL REV", title: "Kisspeptins and reproduction: physiological roles and regulatory mechanisms", year: 2012, identifier: "PMID: 22811428", authors: "Pinilla L, Aguilar E, Dieguez C, Millar RP, Tena-Sempere M", url: "https://pubmed.ncbi.nlm.nih.gov/22811428/" },
    { journal: "WIKIPEDIA", title: "Kisspeptin", url: "https://en.wikipedia.org/wiki/Kisspeptin" },
    { journal: "PUBCHEM", title: "Kisspeptin-10 — CID 11953861", identifier: "CID 11953861", url: "https://pubchem.ncbi.nlm.nih.gov/compound/11953861" },
  ],
  "MOTS-c": [
    { journal: "CELL METAB", title: "The mitochondrial-derived peptide MOTS-c promotes metabolic homeostasis and reduces obesity and insulin resistance", year: 2015, identifier: "PMID: 25738459", authors: "Lee C et al.", url: "https://pubmed.ncbi.nlm.nih.gov/25738459/" },
    { journal: "FRONT ENDOCRINOL", title: "MOTS-c: A promising mitochondrial-derived peptide for therapeutic exploitation", year: 2023, identifier: "PMC9905433", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9905433/" },
    { journal: "WIKIPEDIA", title: "MOTS-c", url: "https://en.wikipedia.org/wiki/MOTS-c" },
  ],
  "Selank": [
    { journal: "ZH NEVROL PSIKHIATR IM S S KORSAKOVA", title: "A comparison of the anxiolytic effect and tolerability of selank and phenazepam in the treatment of anxiety disorders", year: 2014, identifier: "PMID: 25176261", authors: "Medvedev VE et al.", url: "https://pubmed.ncbi.nlm.nih.gov/25176261/" },
    { journal: "EKSP KLIN FARMAKOL", title: "Effects of heptapeptide selank on the content of monoamines and their metabolites in the brain of BALB/C and C57Bl/6 mice: a comparative study", year: 2008, identifier: "PMID: 19093364", authors: "Narkevich VB et al.", url: "https://pubmed.ncbi.nlm.nih.gov/19093364/" },
    { journal: "WIKIPEDIA", title: "Selank", url: "https://en.wikipedia.org/wiki/Selank" },
  ],
  "Semax": [
    { journal: "BRAIN RES", title: "Semax, an analog of ACTH(4-10) with cognitive effects, regulates BDNF and trkB expression in the rat hippocampus", year: 2006, identifier: "PMID: 16996037", authors: "Dolotov OV et al.", url: "https://pubmed.ncbi.nlm.nih.gov/16996037/" },
    { journal: "CELL MOL NEUROBIOL", title: "Semax and Pro-Gly-Pro activate the transcription of neurotrophins and their receptor genes after cerebral ischemia", year: 2010, identifier: "PMID: 19633950", authors: "Dmitrieva VG et al.", url: "https://pubmed.ncbi.nlm.nih.gov/19633950/" },
    { journal: "WIKIPEDIA", title: "Semax", url: "https://en.wikipedia.org/wiki/Semax" },
  ],
  "MT-1": [
    { journal: "NEW ENGLAND JOURNAL OF MEDICINE", title: "Afamelanotide for Erythropoietic Protoporphyria", year: 2015, identifier: "DOI: 10.1056/NEJMoa1411481", authors: "Langendonk JG et al.", url: "https://www.nejm.org/doi/10.1056/NEJMoa1411481" },
    { journal: "WIKIPEDIA", title: "Afamelanotide", url: "https://en.wikipedia.org/wiki/Afamelanotide" },
    { journal: "PUBCHEM", title: "Afamelanotide — CID 16154950", identifier: "CID 16154950", url: "https://pubchem.ncbi.nlm.nih.gov/compound/16154950" },
  ],
  "MT-2": [
    { journal: "ANN N Y ACAD SCI", title: "PT-141: a melanocortin agonist for the treatment of sexual dysfunction", year: 2003, identifier: "PMID: 12851303", authors: "Molinoff PB et al.", url: "https://pubmed.ncbi.nlm.nih.gov/12851303/" },
    { journal: "WIKIPEDIA", title: "Melanotan II", url: "https://en.wikipedia.org/wiki/Melanotan_II" },
    { journal: "PUBCHEM", title: "Melanotan II — CID 16154980", identifier: "CID 16154980", url: "https://pubchem.ncbi.nlm.nih.gov/compound/16154980" },
  ],
  "Thymosin Alpha 1": [
    { journal: "ANN N Y ACAD SCI", title: "Thymosin α1: from bench to bedside", year: 2007, identifier: "PMID: 17600290", authors: "Garaci E et al.", url: "https://pubmed.ncbi.nlm.nih.gov/17600290/" },
    { journal: "EXPERT OPIN BIOL THER", title: "Historical review on thymosin α1 in oncology: preclinical and clinical experiences", year: 2015, identifier: "PMID: 26096345", authors: "Garaci E et al.", url: "https://pubmed.ncbi.nlm.nih.gov/26096345/" },
    { journal: "WIKIPEDIA", title: "Thymalfasin", url: "https://en.wikipedia.org/wiki/Thymalfasin" },
    { journal: "PUBCHEM", title: "Thymosin α1 — CID 16130571", identifier: "CID 16130571", url: "https://pubchem.ncbi.nlm.nih.gov/compound/16130571" },
  ],
  "IGF-1 LR3": [
    { journal: "J MOL ENDOCRINOL", title: "Novel recombinant fusion protein analogues of insulin-like growth factor (IGF)-I indicate the relative importance of IGF-binding protein and receptor binding for enhanced biological potency", year: 1992, identifier: "PMID: 1378742", authors: "Francis GL et al.", url: "https://pubmed.ncbi.nlm.nih.gov/1378742/" },
    { journal: "WIKIPEDIA", title: "IGF-1 LR3", url: "https://en.wikipedia.org/wiki/IGF-1_LR3" },
  ],
  "KPV": [
    { journal: "ENDOCR REV", title: "Alpha-melanocyte-stimulating hormone and related tripeptides: biochemistry, antiinflammatory and protective effects in vitro and in vivo", year: 2008, identifier: "PMID: 18612139", authors: "Brzoska T, Luger TA, Maaser C, Abels C, Böhm M", url: "https://pubmed.ncbi.nlm.nih.gov/18612139/" },
    { journal: "GASTROENTEROLOGY", title: "PepT1-mediated tripeptide KPV uptake reduces intestinal inflammation", year: 2008, identifier: "PMID: 18061177", authors: "Dalmasso G et al.", url: "https://pubmed.ncbi.nlm.nih.gov/18061177/" },
    { journal: "WIKIPEDIA", title: "KPV tripeptide", url: "https://en.wikipedia.org/wiki/KPV_tripeptide" },
    { journal: "PUBCHEM", title: "KPV — CID 125672", identifier: "CID 125672", url: "https://pubchem.ncbi.nlm.nih.gov/compound/125672" },
  ],
  "NAD+": [
    { journal: "NAT REV MOL CELL BIOL", title: "NAD+ metabolism and its roles in cellular processes during ageing", year: 2021, identifier: "PMID: 33353981", authors: "Covarrubias AJ, Perrone R, Grozio A, Verdin E", url: "https://pubmed.ncbi.nlm.nih.gov/33353981/" },
    { journal: "WIKIPEDIA", title: "Nicotinamide adenine dinucleotide", url: "https://en.wikipedia.org/wiki/Nicotinamide_adenine_dinucleotide" },
    { journal: "PUBCHEM", title: "NAD+ — CID 5893", identifier: "CID 5893", url: "https://pubchem.ncbi.nlm.nih.gov/compound/5893" },
  ],
  "HCG": [
    { journal: "INT J MOL SCI", title: "hCG: Biological Functions and Clinical Applications", year: 2017, identifier: "PMC5666719", authors: "Nwabuobi C et al.", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5666719/" },
    { journal: "WIKIPEDIA", title: "Human chorionic gonadotropin", url: "https://en.wikipedia.org/wiki/Human_chorionic_gonadotropin" },
  ],
  "GLOW": [
    { journal: "PHARMACEUTICALS", title: "Multifunctionality and Possible Medical Application of the BPC 157 Peptide — Literature and Patent Review", year: 2025, identifier: "PMC11859134", authors: "BPC-157 component", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11859134/" },
    { journal: "FRONT PHARMACOL", title: "Stable Gastric Pentadecapeptide BPC 157 and Wound Healing", year: 2021, identifier: "PMID: 34267654", authors: "BPC-157 component · Seiwerth S et al.", url: "https://pubmed.ncbi.nlm.nih.gov/34267654/" },
    { journal: "COSMETICS", title: "GHK-Cu may Prevent Oxidative Stress in Skin by Regulating Copper and Modifying Expression of Numerous Antioxidant Genes", year: 2015, identifier: "DOI: 10.3390/cosmetics2030236", authors: "GHK-Cu component · Pickart L, Vasquez-Soltero JM, Margolina A", url: "https://doi.org/10.3390/cosmetics2030236" },
    { journal: "BRAIN SCI", title: "The Effect of the Human Peptide GHK on Gene Expression Relevant to Nervous System Function and Cognitive Decline", year: 2017, identifier: "PMID: 28212278", authors: "GHK-Cu component · Pickart L, Vasquez-Soltero JM, Margolina A", url: "https://pubmed.ncbi.nlm.nih.gov/28212278/" },
    { journal: "EXPERT OPIN BIOL THER", title: "Thymosin β4: a multi-functional regenerative peptide. Basic properties and clinical applications", year: 2012, identifier: "PMID: 22074294", authors: "TB-500 component · Goldstein AL, Hannappel E, Sosne G, Kleinman HK", url: "https://pubmed.ncbi.nlm.nih.gov/22074294/" },
    { journal: "ANN N Y ACAD SCI", title: "A randomized, placebo-controlled, single and multiple dose study of intravenous thymosin β4 in healthy volunteers", year: 2010, identifier: "PMID: 20536472", authors: "TB-500 component · Ruff D, Crockford D, Girardi G, Zhang Y", url: "https://pubmed.ncbi.nlm.nih.gov/20536472/" },
  ],
  "KLOW": [
    { journal: "PHARMACEUTICALS", title: "Multifunctionality and Possible Medical Application of the BPC 157 Peptide — Literature and Patent Review", year: 2025, identifier: "PMC11859134", authors: "BPC-157 component", url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11859134/" },
    { journal: "FRONT PHARMACOL", title: "Stable Gastric Pentadecapeptide BPC 157 and Wound Healing", year: 2021, identifier: "PMID: 34267654", authors: "BPC-157 component · Seiwerth S et al.", url: "https://pubmed.ncbi.nlm.nih.gov/34267654/" },
    { journal: "COSMETICS", title: "GHK-Cu may Prevent Oxidative Stress in Skin by Regulating Copper and Modifying Expression of Numerous Antioxidant Genes", year: 2015, identifier: "DOI: 10.3390/cosmetics2030236", authors: "GHK-Cu component · Pickart L, Vasquez-Soltero JM, Margolina A", url: "https://doi.org/10.3390/cosmetics2030236" },
    { journal: "EXPERT OPIN BIOL THER", title: "Thymosin β4: a multi-functional regenerative peptide. Basic properties and clinical applications", year: 2012, identifier: "PMID: 22074294", authors: "TB-500 component · Goldstein AL, Hannappel E, Sosne G, Kleinman HK", url: "https://pubmed.ncbi.nlm.nih.gov/22074294/" },
    { journal: "ENDOCR REV", title: "Alpha-melanocyte-stimulating hormone and related tripeptides: biochemistry, antiinflammatory and protective effects in vitro and in vivo", year: 2008, identifier: "PMID: 18612139", authors: "KPV component · Brzoska T, Luger TA, Maaser C, Abels C, Böhm M", url: "https://pubmed.ncbi.nlm.nih.gov/18612139/" },
    { journal: "GASTROENTEROLOGY", title: "PepT1-mediated tripeptide KPV uptake reduces intestinal inflammation", year: 2008, identifier: "PMID: 18061177", authors: "KPV component · Dalmasso G et al.", url: "https://pubmed.ncbi.nlm.nih.gov/18061177/" },
  ],
};

function getMolecularProfile(productName) {
  return MOLECULAR_PROFILES[productName] || null;
}

function getReferences(productName) {
  return REFERENCES[productName] || null;
}

// ─── Research Articles ────────────────────────────────────────────────────────
// Long-form research review articles, keyed by URL slug. Adding a new article =
// adding a new entry to this array. Each `content` is a function returning JSX
// so we can keep articles readable inline.
// ARTICLES:START — do not remove. scripts/check-diff-scope.js uses these two
// markers to decide which lines an automated article PR is allowed to touch.
// Bracket-matching the array would be fooled by brackets inside JSX and
// strings; a literal sentinel cannot be.
// Article bodies live in src/article-content.jsx and are loaded on demand;
// see the ArticleBody lazy import above. ARTICLES therefore carries metadata
// only — nothing in the listing pages ever needed the body text.
const ARTICLES = ARTICLE_META;
// ARTICLES:END — do not remove. See the note at ARTICLES:START.

// ─── Scheduled publishing ────────────────────────────────────────────────────
// An article whose `date` is in the future is written and shipped in the bundle
// but not yet public. The check below runs in the browser on every visit, so an
// article goes live by itself on its own date — no deploy, no build, no cron.
// Queue articles with staggered dates and the page publishes on its own.
//
// Every read of ARTICLES must go through publishedArticles() or
// getArticleBySlug(). Reading the raw array anywhere else would leak a queued
// article early — the whole queue is in the bundle, so the date check is the
// only thing keeping unpublished articles out of sight.
// todayISO() and isPublished() live in src/data/routes.js so the build uses the
// very same gate — otherwise a queued article could be absent from the site but
// present in the sitemap, which is a direct invitation for Google to index a
// 404.

function publishedArticles() {
  // Wrapped, not passed by reference: Array.filter calls back with
  // (element, index, array), so `ARTICLES.filter(isPublished)` fed the index
  // into isPublished's `today` parameter and hid every article.
  return ARTICLES.filter(article => isPublished(article));
}

function getArticleBySlug(slug) {
  const article = ARTICLES.find(a => a.slug === slug) || null;
  // Queued articles 404 rather than render. Slugs are guessable, and a draft
  // reachable by typing its URL is not scheduled — it is just published early.
  return article && isPublished(article) ? article : null;
}

// ─── Scroll Reveal Hook ──────────────────────────────────────────────────────
function useScrollReveal(contentKey = null) {
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("revealed");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: "0px 0px -50px 0px" }
    );
    document.querySelectorAll(".scroll-reveal").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [contentKey]);
}

// ─── Animated Count-Up Component ─────────────────────────────────────────────
function CountUp({ end, duration = 1500, suffix = "", prefix = "", start = true }) {
  const [count, setCount] = useState(0);
  const ref = useRef(null);
  const started = useRef(false);
  useEffect(() => {
    if (!start) return undefined;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && !started.current) {
          started.current = true;
          const startTime = performance.now();
          const animate = (now) => {
            const elapsed = now - startTime;
            const progress = Math.min(elapsed / duration, 1);
            const eased = 1 - Math.pow(1 - progress, 3);
            setCount(Math.floor(end * eased));
            if (progress < 1) requestAnimationFrame(animate);
            else setCount(end);
          };
          requestAnimationFrame(animate);
        }
      });
    }, { threshold: 0.3 });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [end, duration, start]);
  return <span ref={ref}>{prefix}{count}{suffix}</span>;
}

// ─── Page Title & Meta Helper ─────────────────────────────────────────────────
// SITE_DOMAIN is imported from src/data/site.js so the prerenderer and the app
// cannot drift on what the canonical host is.

// `image` is a site-relative path (e.g. "/bpc157-10.jpg"); `type` is the
// OpenGraph type, "article" on research pages and "website" everywhere else.
function usePageMeta(title, description, options = {}) {
  const {
    image,
    imageAlt,
    imageWidth,
    imageHeight,
    type = "website",
    noindex = false,
    staffOnly = false,
    revealStaffTitle = false,
  } = options;
  useEffect(() => {
    const suffix = TITLE_SUFFIX;
    // A staff route begins as an anonymous application shell while Supabase
    // resolves the session. Keep that public state generic; reveal the useful
    // tab title only after the user's staff role has been established.
    const fullTitle = staffOnly && !revealStaffTitle
      ? SITE_NAME
      : title ? title + suffix : DEFAULT_TITLE;
    document.title = fullTitle;

    // Find-or-create. The previous version only wrote to tags that already
    // existed in index.html and silently did nothing otherwise, which is why
    // og:image never appeared on any page — the tag was never in the HTML.
    const syncMeta = (attr, key, value) => {
      let el = document.head.querySelector(`meta[${attr}="${key}"]`);
      if (!value) {
        el?.remove();
        return;
      }
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute("content", value);
    };

    // The canonical URL has to name THIS page. index.html hardcodes the
    // homepage, and nothing used to update it, so every article was telling
    // Google "I am a duplicate of /" — an instruction to drop the article from
    // the index in the homepage's favour. Query strings and trailing slashes
    // are stripped so ?ref=... variants collapse onto one canonical address.
    const canonical = staffOnly ? "" : canonicalUrl(window.location.pathname);
    let link = document.head.querySelector('link[rel="canonical"]');
    if (!canonical) {
      link?.remove();
    } else if (!link) {
      link = document.createElement("link");
      link.setAttribute("rel", "canonical");
      document.head.appendChild(link);
    }
    if (canonical) link.setAttribute("href", canonical);

    const absoluteImage = staffOnly ? "" : image
      ? (image.startsWith("http") ? image : `${SITE_DOMAIN}${image}`)
      : `${SITE_DOMAIN}/logo-wide.png`;
    const resolvedImageAlt = imageAlt || (image ? fullTitle : "Tier One BioSystems logo");
    const publicDescription = staffOnly ? "" : description;

    syncMeta("name", "description", publicDescription);
    syncMeta("property", "og:title", staffOnly ? "" : fullTitle);
    syncMeta("property", "og:description", publicDescription);
    syncMeta("property", "og:url", canonical);
    syncMeta("property", "og:type", staffOnly ? "" : type);
    syncMeta("property", "og:image", absoluteImage);
    syncMeta("property", "og:image:alt", staffOnly ? "" : resolvedImageAlt);
    syncMeta("property", "og:image:width", staffOnly ? "" : imageWidth);
    syncMeta("property", "og:image:height", staffOnly ? "" : imageHeight);
    syncMeta("property", "og:site_name", staffOnly ? "" : SITE_NAME);
    syncMeta("name", "twitter:card", staffOnly ? "" : "summary_large_image");
    syncMeta("name", "twitter:title", staffOnly ? "" : fullTitle);
    syncMeta("name", "twitter:description", publicDescription);
    syncMeta("name", "twitter:image", absoluteImage);
    syncMeta("name", "twitter:image:alt", staffOnly ? "" : resolvedImageAlt);

    // Cart, login, signup and account pages are useless as search results and
    // dilute the pages that matter, so they are served but never indexed. The
    // prerendered HTML carries the same directive — see scripts/prerender.js.
    syncMeta("name", "robots", staffOnly
      ? "noindex, nofollow"
      : noindex ? "noindex, follow" : "index, follow");

    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [title, description, image, imageAlt, imageWidth, imageHeight, type, noindex, staffOnly, revealStaffTitle]);
}

// Replaces the route-level JSON-LD in the document head.
//
// The prerendered HTML ships with the correct graph already in place, tagged
// data-tier1-ld. On a client-side navigation that tag is now describing the
// page the customer just left, so it is removed before the new graph goes in.
// Returns a cleanup function for useEffect.
function applyRouteJsonLd(graph) {
  document.querySelectorAll("script[data-tier1-ld]").forEach(el => el.remove());
  const script = document.createElement("script");
  script.type = "application/ld+json";
  script.setAttribute("data-tier1-ld", "");
  script.textContent = JSON.stringify(graph);
  document.head.appendChild(script);
  return () => script.remove();
}

// Static pages take their title and description from the shared route table so
// the prerendered HTML and the client-rendered page cannot drift apart.
function useRouteMeta(path, { revealStaffTitle = false } = {}) {
  const meta = routeMeta(path);
  usePageMeta(meta.title, meta.description, {
    noindex: meta.noindex,
    staffOnly: meta.staffOnly,
    revealStaffTitle,
    image: meta.image,
    imageAlt: meta.imageAlt,
    imageWidth: meta.imageWidth,
    imageHeight: meta.imageHeight,
    type: meta.type,
  });
  return meta;
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const style = document.createElement("style");
style.textContent = `
  :root {
    --bg-primary: #090a0c;
    --bg-card: #111316;
    --bg-card-hover: #181b20;
    --bg-modal: #0d0f12;
    --red-primary: #d93642;
    --red-glow: #ff5964;
    --red-dark: #9f1e29;
    --text-primary: #f4f6f8;
    --text-secondary: #a8afb9;
    --text-dim: #7f8792;
    --border: #292d33;
    --border-hover: #3b414a;
  }

  * { margin: 0; padding: 0; box-sizing: border-box; }

  body {
    background: var(--bg-primary);
    color: var(--text-primary);
    font-family: 'Rajdhani', sans-serif;
    font-weight: 500;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
    overflow-x: hidden;
  }

  button, input, select, textarea { font-family: inherit; }

  #root { min-height: 100vh; }

  .order-app { padding-bottom: env(safe-area-inset-bottom, 0px); }
  .order-app-content > main, .order-app-content > div { padding-top: 24px !important; }
  .order-app-content button, .order-app-content input, .order-app-content select { min-height: 44px; }
  .order-app-content input, .order-app-content select, .order-app-content textarea { font-size: 16px !important; }

  ::-webkit-scrollbar { width: 6px; }
  ::-webkit-scrollbar-track { background: var(--bg-primary); }
  ::-webkit-scrollbar-thumb { background: var(--red-dark); border-radius: 3px; }

  ::selection { background: rgba(217, 54, 66, 0.35); color: #fff; }
  ::placeholder { color: #747c87; opacity: 1; }

  a:focus-visible,
  button:focus-visible,
  input:focus-visible,
  textarea:focus-visible,
  [role="button"]:focus-visible {
    outline: 2px solid var(--red-glow);
    outline-offset: 3px;
  }

  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(30px); }
    to { opacity: 1; transform: translateY(0); }
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes slideUp {
    from { opacity: 0; transform: translateY(60px) scale(0.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  @keyframes glowPulse {
    0%, 100% { box-shadow: 0 0 20px rgba(196, 30, 42, 0.15); }
    50% { box-shadow: 0 0 40px rgba(196, 30, 42, 0.3); }
  }

  @property --card-glow-angle {
    syntax: "<angle>";
    initial-value: 0deg;
    inherits: false;
  }

  @keyframes perimeterTrace {
    to { --card-glow-angle: 360deg; }
  }

  @keyframes borderGlow {
    0%, 100% { border-color: rgba(196, 30, 42, 0.2); }
    50% { border-color: rgba(196, 30, 42, 0.5); }
  }

  @keyframes heroZoom {
    0% { transform: scale(1.0); }
    100% { transform: scale(1.05); }
  }

  @keyframes redGlowBreathe {
    0%, 100% { opacity: 0.6; transform: translate(-50%, -50%) scale(1); }
    50% { opacity: 1; transform: translate(-50%, -50%) scale(1.15); }
  }

  @keyframes pulseReturn {
    0%, 100% { background: rgba(34,197,94,0.08); }
    50% { background: rgba(34,197,94,0.18); }
  }

  @keyframes pulseConfirm {
    0% { box-shadow: 0 0 0 0 rgba(196,30,42,0.6); }
    70% { box-shadow: 0 0 0 14px rgba(196,30,42,0); }
    100% { box-shadow: 0 0 0 0 rgba(196,30,42,0); }
  }

  .article-body h2 {
    font-family: 'Orbitron', sans-serif;
    font-weight: 800;
    font-size: 24px;
    letter-spacing: 0.02em;
    color: var(--text-primary);
    margin-top: 38px;
    margin-bottom: 14px;
    line-height: 1.25;
  }
  .article-body h2:first-child { margin-top: 0; }
  .article-body h3 {
    font-family: 'Orbitron', sans-serif;
    font-weight: 700;
    font-size: 17px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--red-primary);
    margin-top: 28px;
    margin-bottom: 10px;
  }
  .article-body p {
    margin: 0 0 18px;
  }
  .article-body ul {
    margin: 0 0 22px;
    padding-left: 22px;
  }
  .article-body li {
    margin-bottom: 8px;
  }
  .article-body strong {
    color: var(--text-primary);
    font-weight: 700;
  }
  .article-body a {
    color: var(--red-primary);
    text-decoration: none;
    border-bottom: 1px solid rgba(196,30,42,0.4);
  }
  .article-body a:hover {
    border-bottom-color: var(--red-primary);
  }

  /* Scroll reveal — hidden initially, revealed when .revealed is added */
  .scroll-reveal {
    opacity: 0;
    transform: translateY(40px);
    transition: opacity 0.8s ease-out, transform 0.8s ease-out;
  }
  .scroll-reveal.revealed {
    opacity: 1;
    transform: translateY(0);
  }

  /* Enhanced product card hover */
  .product-card-inner {
    transition: transform 0.5s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .product-card.is-interacting .product-card-inner {
    transform: scale(1.06);
  }
  .product-card {
    transition: transform 0.4s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.4s ease, border-color 0.4s ease;
    -webkit-tap-highlight-color: transparent;
  }
  .product-card::after {
    content: "";
    position: absolute;
    inset: 0;
    padding: 1px;
    background: conic-gradient(
      from var(--card-glow-angle),
      transparent 0deg,
      transparent 270deg,
      rgba(196, 30, 42, 0.12) 292deg,
      var(--red-glow) 328deg,
      rgba(196, 30, 42, 0.35) 350deg,
      transparent 360deg
    );
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
    opacity: 0;
    pointer-events: none;
    z-index: 3;
    transition: opacity 0.25s ease;
  }
  .product-card.is-interacting::after {
    opacity: 1;
    animation: perimeterTrace 2.4s linear infinite;
  }
  .product-card.is-interacting {
    transform: translateY(-6px);
    box-shadow: 0 16px 40px rgba(196, 30, 42, 0.18), inset 0 0 0 1px rgba(196, 30, 42, 0.12);
  }

  .product-card-title { overflow-wrap: anywhere; }

  .featured-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  }

  .hero-grid-line {
    position: absolute;
    background: linear-gradient(to bottom, transparent, rgba(196,30,42,0.06), transparent);
    width: 1px;
    height: 100%;
    top: 0;
  }

  @media (max-width: 900px) {
    .featured-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
    .inventory-summary-grid { grid-template-columns: repeat(3, minmax(120px, 1fr)) !important; }
    .inventory-form-grid { grid-template-columns: repeat(2, minmax(180px, 1fr)) !important; }
    .inventory-product-row { grid-template-columns: minmax(200px, 1.4fr) repeat(3, minmax(72px, 0.5fr)) !important; }
    .inventory-lot-grid { grid-template-columns: repeat(2, minmax(150px, 1fr)) !important; }
    .inventory-adjust-grid { grid-template-columns: 120px minmax(190px, 1fr) auto !important; }
    .admin-shipping-fields { grid-template-columns: repeat(2, minmax(100px, 1fr)) !important; }
  }

  @media (max-width: 640px) {
    .inventory-summary-grid { grid-template-columns: repeat(2, minmax(120px, 1fr)) !important; }
    .inventory-form-grid { grid-template-columns: 1fr !important; }
    .inventory-product-row { grid-template-columns: repeat(3, minmax(70px, 1fr)) !important; }
    .inventory-product-row > :first-child { grid-column: 1 / -1; }
    .inventory-lot-grid, .inventory-adjust-grid { grid-template-columns: 1fr !important; }
    .admin-shipping-fields { grid-template-columns: repeat(2, minmax(90px, 1fr)) !important; }
    .footer-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
      gap: 32px 24px !important;
    }
    .footer-brand { grid-column: 1 / -1; }
  }

  @media (max-width: 520px) {
    .product-card-info { padding: 14px 12px 16px !important; }
    .product-card-title {
      font-size: 15px !important;
      letter-spacing: 0.03em !important;
      line-height: 1.2;
    }
    .product-card-price { font-size: 22px !important; }
    .product-card button {
      font-size: 11px !important;
      letter-spacing: 0.1em !important;
    }
  }

  @media (hover: none), (pointer: coarse) {
    .product-card.is-interacting {
      transform: translateY(-2px);
      box-shadow: 0 10px 28px rgba(196, 30, 42, 0.2), inset 0 0 0 1px rgba(196, 30, 42, 0.2);
    }
    .product-card.is-interacting .product-card-inner {
      transform: scale(1.035);
    }
    .product-card.is-interacting::after {
      animation-duration: 1.35s;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      scroll-behavior: auto !important;
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
`;
document.head.appendChild(style);

// ─── Components ──────────────────────────────────────────────────────────────

function CartPopup({ cart, visible, onClose }) {
  const navigate = useNavigate();
  if (!visible || cart.length === 0) return null;

  // Pricing comes from src/data/order-totals.js so the popup, the checkout and
  // the server all quote the same figure.
  const tieredPrice = lineUnitPrice;
  const subtotal = cart.reduce((sum, item) => sum + tieredPrice(item) * item.qty, 0);
  const totalItems = cart.reduce((sum, i) => sum + i.qty, 0);

  return (
    <div style={{
      position: "fixed",
      top: 70,
      right: 20,
      width: 320,
      maxHeight: 420,
      background: "var(--bg-secondary, #141414)",
      border: "1px solid rgba(196,30,42,0.4)",
      borderRadius: 4,
      zIndex: 10000,
      boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
      animation: "fadeUp 0.3s ease-out",
      display: "flex",
      flexDirection: "column",
    }}>
      {/* Header */}
      <div style={{
        padding: "14px 16px",
        borderBottom: "1px solid rgba(196,30,42,0.2)",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
      }}>
        <span style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: "0.1em",
          color: "var(--red-primary)",
          textTransform: "uppercase",
        }}>Item Added to Cart</span>
        <span onClick={onClose} style={{
          cursor: "pointer",
          color: "var(--text-dim)",
          fontSize: 18,
          lineHeight: 1,
        }}>&times;</span>
      </div>

      {/* Items */}
      <div style={{
        flex: 1,
        overflowY: "auto",
        padding: "8px 16px",
      }}>
        {cart.map(item => (
          <div key={item.id} style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 0",
            borderBottom: "1px solid rgba(255,255,255,0.05)",
          }}>
            <div style={{
              width: 44,
              height: 44,
              borderRadius: 4,
              overflow: "hidden",
              flexShrink: 0,
              border: "1px solid rgba(196,30,42,0.2)",
            }}>
              <img
                src={item.image}
                alt={productImageAlt(item)}
                width={PRODUCT_IMAGE_WIDTH}
                height={PRODUCT_IMAGE_HEIGHT}
                decoding="async"
                style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                fontFamily: "'Orbitron', sans-serif",
                fontSize: 11,
                fontWeight: 600,
                color: "var(--text-primary)",
                letterSpacing: "0.04em",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}>{item.name} {item.dose}</div>
              <div style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 13,
                color: "var(--text-dim)",
              }}>Qty: {item.qty}</div>
            </div>
            <div style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text-secondary)",
              whiteSpace: "nowrap",
            }}>${(tieredPrice(item) * item.qty).toFixed(2)}</div>
          </div>
        ))}
      </div>

      {/* Footer */}
      <div style={{
        padding: "12px 16px",
        borderTop: "1px solid rgba(196,30,42,0.2)",
      }}>
        <div style={{
          display: "flex",
          justifyContent: "space-between",
          marginBottom: 12,
        }}>
          <span style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 14,
            color: "var(--text-dim)",
          }}>{totalItems} item{totalItems !== 1 ? "s" : ""}</span>
          <span style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 13,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "0.04em",
          }}>${subtotal.toFixed(2)}</span>
        </div>
        <button onClick={() => { onClose(); navigate("/cart"); }} style={{
          width: "100%",
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: "0.12em",
          padding: "12px 0",
          background: "var(--red-primary)",
          border: "none",
          color: "var(--text-primary)",
          cursor: "pointer",
          textTransform: "uppercase",
          transition: "opacity 0.2s",
        }}>View Cart</button>
      </div>
    </div>
  );
}

const PRIMARY_NAV_ITEMS = [
  "Products",
  ...(RESEARCH_LIBRARY_ENABLED ? ["Research"] : []),
  "Lab Results",
  "Contact",
];

function Header({ cartCount = 0 }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { isLoggedIn } = useAuth();
  const [isMobile, setIsMobile] = useState(window.innerWidth < 640);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);

  const accountLabel = isLoggedIn ? "Account" : "Sign In";
  const navPath = {
    Products: "/products",
    Research: "/research",
    "Lab Results": "/lab-results",
    Contact: "/contact",
  };
  const isActiveNav = (item) => {
    const path = navPath[item];
    if (!path) return false;
    return item === "Products"
      ? location.pathname === path || location.pathname.startsWith("/product/")
      : location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  // Close menu when navigating
  const handleNav = (dest) => {
    setMenuOpen(false);
    if (dest === "Products") navigate("/products");
    else if (dest === "Lab Results") navigate("/lab-results");
    else if (dest === "Research") navigate("/research");
    else if (dest === "Contact") navigate("/contact");
    else if (dest === "Cart") navigate("/cart");
    else if (dest === "Account") navigate(isLoggedIn ? "/account" : "/login");
    else if (dest === "Sign In") navigate("/login");
    else navigate("/");
  };

  return (
    <header style={{
      position: "fixed",
      top: 0,
      left: 0,
      right: 0,
      zIndex: 1000,
      background: "var(--bg-primary)",
      borderBottom: "1px solid rgba(196,30,42,0.15)",
    }}>
      {isSaleActive() && (
        <div style={{
          background: "var(--red-primary)",
          color: "#fff",
          padding: isMobile ? "7px 12px" : "8px 24px",
          fontFamily: "'Orbitron', sans-serif",
          fontSize: isMobile ? 10 : 12,
          fontWeight: 700,
          letterSpacing: isMobile ? "0.1em" : "0.18em",
          textAlign: "center",
          textTransform: "uppercase",
          borderBottom: "1px solid rgba(0,0,0,0.25)",
          lineHeight: 1.4,
        }}>
          <span style={{ fontWeight: 800 }}>{SITEWIDE_SALE.headline}</span>
          <span style={{ opacity: 0.85, fontWeight: 500, letterSpacing: "0.08em", marginLeft: isMobile ? 6 : 12 }}>Ends {formatSaleEndDate(SITEWIDE_SALE.endDate)}</span>
        </div>
      )}
      <div style={{
        maxWidth: 1400,
        margin: "0 auto",
        padding: isMobile ? "4px 16px" : "4px 24px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}>
        <div
          onClick={() => { setMenuOpen(false); navigate("/"); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          style={{
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 14,
          }}
        >
          <img
            src="/logo-wide.png"
            alt="Tier One BioSystems"
            style={{
              height: isMobile ? 72 : 80,
              width: "auto",
              objectFit: "contain",
            }}
          />
        </div>

        <nav style={{ display: "flex", gap: isMobile ? 16 : 32, alignItems: "center" }}>
          {/* Desktop nav */}
          {!isMobile && PRIMARY_NAV_ITEMS.map(item => (
            <span
              key={item}
              onClick={() => handleNav(item)}
              style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontWeight: 600,
                fontSize: 13,
                letterSpacing: "0.15em",
                textTransform: "uppercase",
                color: isActiveNav(item) ? "var(--red-primary)" : "var(--text-secondary)",
                cursor: "pointer",
                transition: "color 0.2s",
                position: "relative",
                borderBottom: isActiveNav(item) ? "1px solid var(--red-primary)" : "1px solid transparent",
                paddingBottom: 4,
              }}
              onMouseEnter={e => e.target.style.color = "var(--red-primary)"}
              onMouseLeave={e => e.target.style.color = isActiveNav(item) ? "var(--red-primary)" : "var(--text-secondary)"}
            >{item}</span>
          ))}

          {/* Account / Sign In (desktop) */}
          {!isMobile && (
            <span
              onClick={() => handleNav("Account")}
              style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontWeight: 600,
                fontSize: 13,
                letterSpacing: "0.15em",
                textTransform: "uppercase",
                color: isLoggedIn ? "var(--red-primary)" : "var(--text-secondary)",
                cursor: "pointer",
                transition: "color 0.2s",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
              }}
              onMouseEnter={e => e.currentTarget.style.color = "var(--red-primary)"}
              onMouseLeave={e => e.currentTarget.style.color = isLoggedIn ? "var(--red-primary)" : "var(--text-secondary)"}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              {accountLabel}
            </span>
          )}

          {/* Cart icon (always visible) */}
          <div role="button" tabIndex={0} aria-label="Shopping cart" onClick={() => { setMenuOpen(false); navigate("/cart"); }} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setMenuOpen(false); navigate("/cart"); } }} style={{ position: "relative", display: "inline-flex", cursor: "pointer" }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={location.pathname === "/cart" ? "var(--red-primary)" : "var(--text-secondary)"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="9" cy="20" r="1" />
              <circle cx="19" cy="20" r="1" />
              <path d="M3 4h2l2.4 10.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 1.9-1.4L21 8H6" />
            </svg>
            {cartCount > 0 && (
              <span style={{
                position: "absolute",
                top: -6,
                right: -8,
                background: "var(--red-primary)",
                color: "#fff",
                fontSize: 11,
                fontFamily: "'Orbitron', sans-serif",
                fontWeight: 700,
                borderRadius: "50%",
                width: 16,
                height: 16,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}>{cartCount}</span>
            )}
          </div>

          {/* Hamburger button (mobile only) */}
          {isMobile && (
            <div
              role="button"
              tabIndex={0}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen(!menuOpen)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setMenuOpen(!menuOpen); } }}
              style={{
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 5,
                padding: 4,
                marginLeft: 4,
              }}
            >
              <span style={{
                display: "block",
                width: 22,
                height: 2,
                background: menuOpen ? "var(--red-primary)" : "var(--text-secondary)",
                transition: "all 0.3s",
                transform: menuOpen ? "rotate(45deg) translate(3.5px, 3.5px)" : "none",
              }} />
              <span style={{
                display: "block",
                width: 22,
                height: 2,
                background: menuOpen ? "transparent" : "var(--text-secondary)",
                transition: "all 0.3s",
              }} />
              <span style={{
                display: "block",
                width: 22,
                height: 2,
                background: menuOpen ? "var(--red-primary)" : "var(--text-secondary)",
                transition: "all 0.3s",
                transform: menuOpen ? "rotate(-45deg) translate(3.5px, -3.5px)" : "none",
              }} />
            </div>
          )}
        </nav>
      </div>

      {/* Mobile dropdown menu */}
      {isMobile && menuOpen && (
        <div style={{
          background: "rgba(10,10,10,0.98)",
          borderTop: "1px solid rgba(196,30,42,0.15)",
          padding: "12px 0",
          animation: "fadeIn 0.2s ease-out",
        }}>
          {[...PRIMARY_NAV_ITEMS, "Cart", accountLabel].map(item => (
            <div
              key={item}
              onClick={() => handleNav(item)}
              style={{
                padding: "14px 24px",
                fontFamily: "'Rajdhani', sans-serif",
                fontWeight: 600,
                fontSize: 15,
                letterSpacing: "0.15em",
                textTransform: "uppercase",
                color: (item === accountLabel && isLoggedIn) ? "var(--red-primary)" : "var(--text-secondary)",
                cursor: "pointer",
                borderBottom: "1px solid rgba(255,255,255,0.05)",
                transition: "all 0.2s",
              }}
            >{item}</div>
          ))}
        </div>
      )}
    </header>
  );
}

function Hero({ statsActive = true }) {
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState(typeof window !== "undefined" && window.innerWidth < 700);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <section style={{
      position: "relative",
      paddingTop: isMobile ? 104 : 116,
      paddingBottom: isMobile ? 64 : 80,
      overflow: "hidden",
      textAlign: "center",
      minHeight: "clamp(380px, 55vh, 620px)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    }}>
      {/* Lab corridor hero imagery with zoom + parallax */}
      <div style={{
        position: "absolute",
        inset: 0,
        backgroundColor: "#090a0c",
        backgroundImage: `url('${isMobile ? "/hero-lab-corridor-logo-v2-mobile.webp" : "/hero-lab-corridor-logo-v2.webp"}')`,
        // Mobile uses its portrait composition, shifted right into the open
        // column beside the proof points while the desktop crop stays intact.
        backgroundSize: isMobile ? "auto 76%" : "cover",
        backgroundPosition: isMobile ? "calc(100% + 60px) calc(50% - 70px)" : "center top",
        backgroundRepeat: "no-repeat",
        opacity: isMobile ? 0.66 : 0.78,
        pointerEvents: "none",
        transformOrigin: isMobile ? "center center" : "center top",
        animation: isMobile ? "none" : "heroZoom 24s ease-in-out infinite alternate",
      }} />

      {/* Dark overlay for text readability */}
      <div style={{
        position: "absolute",
        inset: 0,
        background: isMobile
          ? "linear-gradient(to right, rgba(9,10,12,0.35) 0%, rgba(9,10,12,0.08) 100%), linear-gradient(to bottom, rgba(9,10,12,0.18) 0%, rgba(9,10,12,0.48) 52%, rgba(9,10,12,0.96) 100%)"
          : "linear-gradient(to bottom, rgba(9,10,12,0.22) 0%, rgba(9,10,12,0.5) 55%, rgba(9,10,12,0.95) 100%)",
        pointerEvents: "none",
      }} />

      {/* Red glow behind text — breathes */}
      <div style={{
        position: "absolute",
        top: "40%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        width: 700,
        height: 500,
        background: "radial-gradient(ellipse, rgba(196,30,42,0.15) 0%, transparent 65%)",
        pointerEvents: "none",
        animation: "redGlowBreathe 6s ease-in-out infinite",
      }} />

      <div style={{
        position: "relative",
        zIndex: 1,
        animation: "fadeUp 1s ease-out",
        padding: "0 24px",
        maxWidth: 1400,
        margin: "0 auto",
        width: "100%",
        textAlign: "left",
      }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 400,
          fontSize: 12,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 20,
          textTransform: "uppercase",
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}>
          RESEARCH GRADE PEPTIDES
        </div>

        <h1 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 900,
          lineHeight: 1.0,
          marginBottom: 16,
          textTransform: "uppercase",
        }}>
          <span style={{
            display: "block",
            fontSize: "clamp(40px, 7vw, 80px)",
            color: "var(--text-primary)",
            letterSpacing: "0.04em",
          }}>TIER ONE</span>
          <span style={{
            display: "block",
            fontSize: "clamp(40px, 7vw, 80px)",
            color: "var(--red-primary)",
            letterSpacing: "0.04em",
          }}>BIOSYSTEMS</span>
        </h1>

        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: "clamp(20px, 3vw, 30px)",
          fontWeight: 500,
          fontStyle: "italic",
          color: "var(--text-secondary)",
          marginBottom: 24,
          letterSpacing: "0.02em",
        }}>Precision. Purity. Tier One.</div>

        <p style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 18,
          fontWeight: 500,
          color: "var(--text-secondary)",
          maxWidth: 560,
          lineHeight: 1.7,
          letterSpacing: "0.02em",
          marginBottom: 28,
          background: "rgba(9,10,12,0.76)",
          padding: "14px 18px",
          borderLeft: "2px solid var(--red-primary)",
        }}>
          Industry-leading research peptides synthesized to the highest standards.
          Every compound is independently verified — because precision is non-negotiable.
        </p>

        <div style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 36,
        }}>
          {["99%+ PURITY", "THIRD-PARTY TESTED", "RESEARCH USE ONLY", "FREE SHIPPING $200+"].map((badge, i) => (
            <span key={i} style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.1em",
              padding: "8px 16px",
              border: "1px solid rgba(196,30,42,0.4)",
              background: "rgba(9,10,12,0.58)",
              color: "var(--red-primary)",
              animation: `fadeUp ${0.8 + i * 0.15}s ease-out`,
            }}>{badge}</span>
          ))}
        </div>

        <div style={{
          display: "flex",
          gap: 16,
          flexWrap: "wrap",
        }}>
          <button onClick={() => navigate("/contact")} style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: "0.15em",
            padding: "16px 36px",
            background: "var(--red-primary)",
            border: "none",
            color: "var(--text-primary)",
            cursor: "pointer",
            textTransform: "uppercase",
            transition: "all 0.2s",
          }}>CONTACT US</button>
          <button onClick={() => navigate("/lab-results")} style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: "0.15em",
            padding: "16px 36px",
            background: "transparent",
            border: "1px solid var(--border-hover)",
            color: "var(--text-secondary)",
            cursor: "pointer",
            textTransform: "uppercase",
            transition: "all 0.2s",
          }}>VIEW LAB RESULTS</button>
        </div>

        {/* Animated stats */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 24,
          marginTop: 56,
          maxWidth: 720,
        }}>
          {[
            { value: 99, suffix: "%+", label: "Purity Verified" },
            { value: 25, suffix: "+", label: "Compounds" },
            { value: 200, prefix: "$", suffix: "+", label: "Free Shipping" },
            { value: 24, suffix: "h", label: "Order Processing" },
          ].map((stat, i) => (
            <div key={i} style={{
              padding: "18px 16px",
              border: "1px solid rgba(217,54,66,0.28)",
              background: "rgba(9,10,12,0.72)",
              backdropFilter: "blur(8px)",
              textAlign: "center",
            }}>
              <div style={{
                fontFamily: "'Orbitron', sans-serif",
                fontWeight: 800,
                fontSize: 32,
                color: "var(--red-primary)",
                letterSpacing: "0.02em",
                marginBottom: 4,
              }}><CountUp end={stat.value} prefix={stat.prefix || ""} suffix={stat.suffix} duration={1800} start={statsActive} /></div>
              <div style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 12,
                fontWeight: 600,
                color: "var(--text-secondary)",
                letterSpacing: "0.1em",
                textTransform: "uppercase",
              }}>{stat.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom line */}
      <div style={{
        position: "absolute",
        bottom: 0,
        left: "10%",
        right: "10%",
        height: 1,
        background: "linear-gradient(to right, transparent, rgba(196,30,42,0.2), transparent)",
      }} />
    </section>
  );
}

function ProductCard({ product, index, onClick, onAddToCart }) {
  const [isInteracting, setIsInteracting] = useState(false);
  const cardRef = useRef(null);
  const href = `/product/${product.id}`;

  // Touchscreens do not have a durable hover state. Activate the card while it
  // passes through the useful part of the viewport instead, so the animation
  // plays naturally during a scroll and never requires a long press.
  useEffect(() => {
    const card = cardRef.current;
    if (
      !card
      || typeof IntersectionObserver === "undefined"
      || typeof window.matchMedia !== "function"
      || !window.matchMedia("(hover: none), (pointer: coarse)").matches
    ) return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      setIsInteracting(entry.isIntersecting && entry.intersectionRatio >= 0.45);
    }, {
      threshold: 0.45,
      rootMargin: "-12% 0px -12% 0px",
    });

    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  // The card opens a quick-view panel rather than navigating, which is why it
  // used to be a plain clickable <div>. That made every product page invisible
  // to crawlers (they follow href attributes, not click handlers) and
  // unreachable by keyboard.
  //
  // It is now a real link that happens to intercept ordinary left-clicks. A
  // crawler sees a normal <a href>; a keyboard user can Tab to it and press
  // Enter; cmd/ctrl/middle-click still open the product page in a new tab,
  // because those are left to the browser.
  const openQuickView = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onClick(product);
  };

  return (
    <div
      ref={cardRef}
      className={`product-card${isInteracting ? " is-interacting" : ""}`}
      onClick={() => onClick(product)}
      onPointerEnter={event => {
        if (event.pointerType !== "touch") setIsInteracting(true);
      }}
      onPointerLeave={event => {
        if (event.pointerType !== "touch") setIsInteracting(false);
      }}
      onFocusCapture={() => setIsInteracting(true)}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsInteracting(false);
      }}
      style={{
        position: "relative",
        background: isInteracting ? "var(--bg-card-hover)" : "var(--bg-card)",
        border: `1px solid ${isInteracting ? "rgba(196,30,42,0.68)" : "var(--border)"}`,
        cursor: "pointer",
        touchAction: "pan-y",
        WebkitTouchCallout: "none",
        animation: `fadeUp ${0.4 + index * 0.05}s ease-out`,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Image */}
      <div style={{
        position: "relative",
        paddingTop: "100%",
        overflow: "hidden",
        background: "#080808",
      }}>
        {/* aria-hidden + tabIndex -1: the title link below is the one that
            carries this card in the tab order, so the image does not add a
            second stop pointing at the same URL. */}
        <a
          href={href}
          onClick={openQuickView}
          tabIndex={-1}
          aria-hidden="true"
          className="product-card-inner"
          style={{ position: "absolute", inset: 0, display: "block" }}
        >
          <img
            src={product.image}
            alt={productImageAlt(product)}
            width={PRODUCT_IMAGE_WIDTH}
            height={PRODUCT_IMAGE_HEIGHT}
            loading="lazy"
            decoding="async"
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        </a>
      </div>

      {/* Info */}
      <div className="product-card-info" style={{ padding: "16px 18px 20px", flex: 1, display: "flex", flexDirection: "column" }}>
        <a
          href={href}
          onClick={openQuickView}
          className="product-card-title"
          style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 18,
            letterSpacing: "0.05em",
            marginBottom: 2,
            color: "inherit",
            textDecoration: "none",
            display: "block",
          }}
        >{product.name} <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>{product.dose}</span></a>

        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontWeight: 600,
          fontSize: 16,
          color: "var(--text-secondary)",
          marginBottom: 14,
        }}>{product.dose}</div>

        <div style={{ marginTop: "auto", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          {isSaleActive() ? (<>
            <span className="product-card-price" style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 26, color: "var(--text-primary)" }}>${applySale(product.price)}</span>
            <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-dim)", textDecoration: "line-through" }}>${product.price}</span>
            <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--red-primary)", fontWeight: 700 }}>5+ @ ${applySale(product.bulk)}</span>
          </>) : (<>
            <span className="product-card-price" style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 26, color: "var(--text-primary)" }}>${product.price}</span>
            <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, color: "var(--red-primary)", fontWeight: 700 }}>5+ @ ${product.bulk}</span>
          </>)}
        </div>
        <button
          onClick={e => { e.stopPropagation(); onAddToCart(product); }}
          style={{
            marginTop: 14,
            width: "100%",
            padding: "9px 0",
            background: "transparent",
            border: "1px solid var(--red-primary)",
            color: "var(--red-primary)",
            fontFamily: "'Rajdhani', sans-serif",
            fontWeight: 700,
            fontSize: 13,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
          }}
          onMouseEnter={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          onMouseLeave={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
        >Add to Cart</button>
      </div>

      {/* Bottom accent line */}
      <div style={{
        height: 2,
        background: isInteracting
          ? "linear-gradient(to right, var(--red-primary), var(--red-dark), transparent)"
          : "linear-gradient(to right, rgba(196,30,42,0.15), transparent)",
        transition: "all 0.35s ease",
      }} />
    </div>
  );
}

function MolecularProfile({ product, compact }) {
  const profile = getMolecularProfile(product.name);
  if (!profile) return null;
  const isBlend = Array.isArray(profile.components);
  const sectionLabel = isBlend ? "Composition Profile" : "Molecular Profile";
  const rows = isBlend
    ? [
        { label: "Type", value: profile.type },
        ...profile.components.map(c => ({ label: c.name, value: `${c.dose} — ${c.role}` })),
        { label: "Total Content", value: profile.totalContent },
        { label: "Form", value: profile.form },
      ].filter(r => r.value)
    : [
        { label: "Type", value: profile.type },
        { label: "Amino acids", value: profile.aminoAcids },
        { label: "Molecular weight", value: profile.molecularWeight },
        { label: "CAS Number", value: profile.casNumber },
        { label: "Molecular formula", value: profile.molecularFormula },
        { label: "Modification", value: profile.modification },
      ].filter(r => r.value);

  if (compact) {
    return (
      <div style={{
        border: "1px solid var(--border)",
        background: "rgba(17,17,17,0.5)",
      }}>
        <div style={{
          padding: "10px 14px",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.15em",
          color: "var(--red-primary)",
          textTransform: "uppercase",
        }}>{sectionLabel}</div>
        {rows.map((row, i) => (
          <div key={row.label} style={{
            display: "grid",
            gridTemplateColumns: "minmax(100px, 32%) 1fr",
            alignItems: "baseline",
            gap: 12,
            padding: "9px 14px",
            borderTop: i === 0 ? "none" : "1px solid rgba(255,255,255,0.04)",
          }}>
            <span style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: "0.08em",
              color: "var(--text-dim)",
              textTransform: "uppercase",
            }}>{row.label}</span>
            <span style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text-primary)",
              wordBreak: "break-word",
              lineHeight: 1.4,
            }}>{row.value}</span>
          </div>
        ))}
        {profile.pubchemCID && (
          <a
            href={`https://pubchem.ncbi.nlm.nih.gov/compound/${profile.pubchemCID}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "block",
              padding: "9px 14px",
              borderTop: "1px solid rgba(255,255,255,0.06)",
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 13,
              fontWeight: 600,
              color: "var(--red-primary)",
              textDecoration: "none",
            }}
          >PubChem — CID {profile.pubchemCID}</a>
        )}
      </div>
    );
  }

  return (
    <div style={{
      border: "1px solid var(--border)",
      background: "var(--bg-card)",
      padding: "24px 28px",
    }}>
      <div style={{
        fontFamily: "'Orbitron', sans-serif",
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.18em",
        color: "var(--red-primary)",
        textTransform: "uppercase",
        marginBottom: 10,
      }}>{sectionLabel}</div>
      <h3 style={{
        fontFamily: "'Orbitron', sans-serif",
        fontWeight: 800,
        fontSize: 22,
        letterSpacing: "0.02em",
        marginBottom: 18,
        color: "var(--text-primary)",
      }}>What is {product.name}?</h3>
      <div style={{
        border: "1px solid var(--border)",
        background: "rgba(17,17,17,0.5)",
      }}>
        {rows.map((row, i) => (
          <div key={row.label} style={{
            display: "grid",
            gridTemplateColumns: "minmax(120px, 35%) 1fr",
            alignItems: "baseline",
            gap: 16,
            padding: "12px 18px",
            borderTop: i === 0 ? "none" : "1px solid rgba(255,255,255,0.04)",
          }}>
            <span style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.1em",
              color: "var(--red-primary)",
              textTransform: "uppercase",
            }}>{row.label}</span>
            <span style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              fontWeight: 600,
              color: "var(--text-primary)",
              wordBreak: "break-word",
            }}>{row.value}</span>
          </div>
        ))}
      </div>
      {profile.pubchemCID && (
        <a
          href={`https://pubchem.ncbi.nlm.nih.gov/compound/${profile.pubchemCID}`}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "inline-block",
            marginTop: 14,
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 14,
            fontWeight: 600,
            color: "var(--red-primary)",
            textDecoration: "none",
          }}
        >PubChem — CID {profile.pubchemCID}</a>
      )}
    </div>
  );
}

// References we are willing to show under a "peer-reviewed research" heading.
// Wikipedia entries stay in the underlying data as background reading but are
// never rendered as a citation.
const NON_CITABLE_SOURCES = new Set(["WIKIPEDIA"]);
function citableReferences(refs) {
  if (!Array.isArray(refs)) return [];
  return refs.filter(ref => !NON_CITABLE_SOURCES.has((ref?.journal || "").toUpperCase()));
}

function SourcesReferences({ product }) {
  // Wikipedia is fine as background reading and useless as a citation under a
  // heading that says "peer-reviewed research". It stays in the source data —
  // it is genuinely where some of this was checked — but it is not presented
  // to customers as evidence.
  const refs = citableReferences(getReferences(product.name));
  if (!refs || refs.length === 0) return null;
  const isMobile = window.innerWidth < 700;
  const profile = getMolecularProfile(product.name);
  const isBlend = Array.isArray(profile?.components);
  return (
    <div>
      <div style={{ marginBottom: isBlend ? 12 : 18 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.18em",
          color: "var(--red-primary)",
          textTransform: "uppercase",
          marginBottom: 6,
        }}>{isBlend ? "Research on individual components" : "Peer-reviewed research"}</div>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 22,
          letterSpacing: "0.02em",
          color: "var(--text-primary)",
        }}>Sources &amp; References</div>
      </div>
      {isBlend && (
        <div style={{
          padding: "10px 14px",
          marginBottom: 16,
          border: "1px solid rgba(196,30,42,0.15)",
          background: "rgba(196,30,42,0.04)",
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 14,
          color: "var(--text-secondary)",
          lineHeight: 1.5,
        }}>No published clinical research exists on this specific blend formulation. Citations below reference the individual component compounds.</div>
      )}
      <div style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(240px, 1fr))",
        gap: 12,
      }}>
        {refs.map((ref, i) => (
          <a
            key={i}
            href={ref.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "block",
              padding: "16px 18px",
              border: "1px solid var(--border)",
              background: "rgba(17,17,17,0.5)",
              textDecoration: "none",
              transition: "all 0.2s",
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = "rgba(196,30,42,0.4)"; e.currentTarget.style.background = "rgba(196,30,42,0.04)"; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "rgba(17,17,17,0.5)"; }}
          >
            <div style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.12em",
              color: "var(--red-primary)",
              marginBottom: 8,
              textTransform: "uppercase",
            }}>{ref.journal}</div>
            <div style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              fontWeight: 600,
              color: "var(--text-primary)",
              lineHeight: 1.35,
              marginBottom: 8,
            }}>{ref.title}</div>
            <div style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 13,
              color: "var(--text-dim)",
              marginBottom: ref.authors ? 6 : 10,
            }}>{ref.year ? `${ref.year} · ` : ""}{ref.identifier}</div>
            {ref.authors && (
              <div style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 13,
                fontStyle: "italic",
                color: "var(--text-secondary)",
                marginBottom: 10,
              }}>{ref.authors}</div>
            )}
            <div style={{
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 13,
              fontWeight: 600,
              color: "var(--red-primary)",
            }}>View Source ↗</div>
          </a>
        ))}
      </div>
    </div>
  );
}

function ProductQuickView({ product, onClose, onAddToCart, onViewDetails }) {
  const overlayRef = useRef(null);
  const isMobile = window.innerWidth < 700;

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  return (
    <div
      ref={overlayRef}
      onClick={e => e.target === overlayRef.current && onClose()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2000,
        background: "rgba(0,0,0,0.85)",
        backdropFilter: "blur(12px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: isMobile ? 12 : 20,
        animation: "fadeIn 0.25s ease-out",
      }}
    >
      <div style={{
        position: "relative",
        background: "var(--bg-modal)",
        border: "1px solid rgba(196,30,42,0.2)",
        maxWidth: 800,
        width: "100%",
        maxHeight: "90vh",
        overflow: "auto",
        animation: "slideUp 0.4s cubic-bezier(0.16, 1, 0.3, 1)",
      }}>
        {/* Close button */}
        <button
          aria-label="Close"
          onClick={onClose}
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            zIndex: 10,
            width: 32,
            height: 32,
            border: "1px solid var(--border)",
            background: "rgba(10,10,10,0.9)",
            color: "var(--text-secondary)",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 18,
            fontWeight: 300,
            transition: "all 0.2s",
          }}
          onMouseEnter={e => { e.target.style.borderColor = "var(--red-primary)"; e.target.style.color = "var(--red-primary)"; }}
          onMouseLeave={e => { e.target.style.borderColor = "var(--border)"; e.target.style.color = "var(--text-secondary)"; }}
        >✕</button>

        {/* Image */}
        <div style={{
          // The catalog photos use a nearly-black studio backdrop. Matching
          // that tone here and seating the image directly on the lower edge
          // prevents the square JPEG boundary from showing around the vial or
          // cutting across its reflection.
          background: "#010403",
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          overflow: "hidden",
          height: isMobile ? 280 : 360,
        }}>
          <img
            src={product.image}
            alt={productImageAlt(product)}
            width={PRODUCT_IMAGE_WIDTH}
            height={PRODUCT_IMAGE_HEIGHT}
            decoding="async"
            style={{ display: "block", width: "auto", height: "100%", maxWidth: "100%", objectFit: "contain" }}
          />
        </div>

        {/* Info */}
        <div style={{ padding: "20px 24px" }}>
          <div style={{
            display: "grid",
            gridTemplateColumns: isMobile || !getMolecularProfile(product.name) ? "1fr" : "1fr 1fr",
            gap: 20,
            marginBottom: 16,
          }}>
            {/* Left column: name, price, purity */}
            <div>
              <h2 style={{
                fontFamily: "'Orbitron', sans-serif",
                fontWeight: 800,
                fontSize: 22,
                letterSpacing: "0.03em",
                lineHeight: 1.1,
                marginBottom: 4,
              }}>{product.name}</h2>
              <div style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 16,
                color: "var(--text-secondary)",
                marginBottom: 16,
              }}>{product.dose}</div>

              {/* Price */}
              {isSaleActive() ? (<>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 2 }}>
                  <span style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 24, color: "var(--text-primary)" }}>${applySale(product.price)}</span>
                  <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--text-secondary)" }}>/vial</span>
                  <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, color: "var(--text-dim)", textDecoration: "line-through" }}>${product.price}</span>
                </div>
                <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.15em", color: "var(--red-primary)", fontWeight: 700, marginBottom: 6 }}>SAVE {SITEWIDE_SALE.percentOff}%</div>
                <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--red-primary)", fontWeight: 700, marginBottom: 16 }}>5+ Vials: ${applySale(product.bulk)} each <span style={{ color: "var(--text-dim)", fontWeight: 400, textDecoration: "line-through", fontSize: 14, marginLeft: 6 }}>${product.bulk}</span></div>
              </>) : (<>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
                  <span style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 24 }}>${product.price}</span>
                  <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--text-secondary)" }}>/vial</span>
                </div>
                <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--red-primary)", fontWeight: 700, marginBottom: 16 }}>5+ Vials: ${product.bulk} each</div>
              </>)}

              {/* Purity + Form */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {[{ label: product.composition ? "COMPOSITION" : "PURITY", value: product.composition || product.purity }, { label: "FORM", value: product.form || "Lyophilized" }].map((s, i) => (
                  <div key={i} style={{ padding: "8px 12px", border: "1px solid var(--border)" }}>
                    <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, fontWeight: 600, letterSpacing: "0.1em", color: "var(--text-dim)", marginBottom: 3 }}>{s.label}</div>
                    <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{s.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right column: molecular profile */}
            {getMolecularProfile(product.name) && (
              <div>
                <MolecularProfile product={product} compact />
              </div>
            )}
          </div>

          {/* Buttons */}
          <button onClick={() => onAddToCart(product)} style={{
            width: "100%",
            padding: "12px 0",
            background: "var(--red-primary)",
            border: "1px solid var(--red-primary)",
            color: "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
            marginBottom: 10,
          }}
            onMouseEnter={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          >ADD TO CART</button>

          <button onClick={() => { onClose(); onViewDetails(product); }} style={{
            width: "100%",
            padding: "12px 0",
            background: "transparent",
            border: "1px solid var(--border)",
            color: "var(--text-secondary)",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
          }}
            onMouseEnter={e => { e.target.style.borderColor = "var(--red-primary)"; e.target.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.target.style.borderColor = "var(--border)"; e.target.style.color = "var(--text-secondary)"; }}
          >VIEW FULL DETAILS</button>
        </div>
      </div>
    </div>
  );
}

const FOOTER_LINK_STYLE = {
  fontFamily: "'Rajdhani', sans-serif",
  fontSize: 13,
  color: "var(--text-secondary)",
  cursor: "pointer",
  textDecoration: "none",
  transition: "color 0.2s",
  display: "block",
  padding: "4px 0",
};
function FooterLink({ to, children }) {
  const navigate = useNavigate();
  return (
    <a
      href={to}
      onClick={(e) => { e.preventDefault(); navigate(to); }}
      style={FOOTER_LINK_STYLE}
      onMouseEnter={e => e.target.style.color = "var(--red-primary)"}
      onMouseLeave={e => e.target.style.color = "var(--text-secondary)"}
    >{children}</a>
  );
}

function Footer() {
  const headingStyle = {
    fontFamily: "'Orbitron', sans-serif",
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.15em",
    color: "var(--red-primary)",
    textTransform: "uppercase",
    marginBottom: 14,
  };
  return (
    <footer style={{
      borderTop: "1px solid var(--border)",
      paddingTop: 60,
    }}>
      <div className="footer-grid" style={{
        maxWidth: 1200,
        margin: "0 auto",
        padding: "0 24px",
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 40,
        marginBottom: 40,
      }}>
        <div className="footer-brand">
          <div style={headingStyle}>Tier One Bio</div>
          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 13,
            color: "var(--text-secondary)",
            lineHeight: 1.7,
          }}>
            Research-grade peptides with 99%+ purity. Lot-tested and US-based.
          </div>
        </div>

        <div>
          <div style={headingStyle}>Shop</div>
          <FooterLink to="/products">All Products</FooterLink>
          {RESEARCH_LIBRARY_ENABLED && <FooterLink to="/research">Research</FooterLink>}
          <FooterLink to="/lab-results">Lab Results</FooterLink>
        </div>

        <div>
          <div style={headingStyle}>Info</div>
          <FooterLink to="/about">About</FooterLink>
          <FooterLink to="/faq">FAQ</FooterLink>
          <FooterLink to="/testing-standards">Testing Standards</FooterLink>
          <FooterLink to="/contact">Contact</FooterLink>
        </div>

        <div>
          <div style={headingStyle}>Policies</div>
          <FooterLink to="/shipping">Shipping</FooterLink>
          <FooterLink to="/returns">Returns</FooterLink>
          <FooterLink to="/terms">Terms of Service</FooterLink>
          <FooterLink to="/privacy">Privacy Policy</FooterLink>
          <FooterLink to="/security">Vulnerability Disclosure</FooterLink>
          <button
            type="button"
            onClick={openCookieSettings}
            style={{
              ...FOOTER_LINK_STYLE,
              background: "none",
              border: 0,
              padding: "4px 0",
              textAlign: "left",
              width: "100%",
            }}
            onMouseEnter={e => { e.target.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.target.style.color = "var(--text-secondary)"; }}
          >
            Cookie Settings
          </button>
        </div>
      </div>

      <div style={{
        borderTop: "1px solid var(--border)",
        padding: "28px 24px",
        textAlign: "center",
      }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 14,
          letterSpacing: "0.15em",
          marginBottom: 6,
        }}>TIER ONE BIOSYSTEMS</div>
        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 12,
          color: "var(--text-dim)",
          marginBottom: 16,
          lineHeight: 1.6,
        }}>
          All products are sold for research and laboratory use only.
          <br />Not for human consumption. Not a drug, food, or cosmetic.
        </div>
        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 12,
          color: "var(--text-secondary)",
          letterSpacing: "0.05em",
        }}>© 2026 Tier One BioSystems. All rights reserved.</div>
      </div>
    </footer>
  );
}

// ─── Contact Page ────────────────────────────────────────────────────────────

function ContactPage() {
  useRouteMeta("/contact");
  const [form, setForm] = useState({ name: "", email: "", subject: "", message: "" });
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);

  const inputStyle = {
    width: "100%",
    padding: "12px 16px",
    background: "rgba(17,17,17,0.8)",
    border: "1px solid var(--border)",
    color: "var(--text-primary)",
    fontFamily: "'Rajdhani', sans-serif",
    fontSize: 16,
    outline: "none",
    boxSizing: "border-box",
  };

  const labelStyle = {
    fontFamily: "'Orbitron', sans-serif",
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: "0.15em",
    color: "var(--text-secondary)",
    textTransform: "uppercase",
    marginBottom: 8,
    display: "block",
  };

  function handleSubmit(e) {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    const formData = new URLSearchParams();
    formData.append("form-name", "contact");
    formData.append("bot-field", "");
    formData.append("name", form.name);
    formData.append("email", form.email);
    formData.append("subject", form.subject);
    formData.append("message", form.message);
    fetch("/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formData.toString(),
    }).then((res) => {
      if (res.ok) setSubmitted(true);
      else console.error("Form submission failed:", res.status);
    }).catch((err) => console.error("Form error:", err)).finally(() => setSending(false));
  }

  return (
    <div style={{ maxWidth: 700, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 48 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          textTransform: "uppercase",
          marginBottom: 16,
        }}>Get In Touch</div>
        <h2 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: "clamp(24px, 5vw, 42px)",
          color: "var(--text-primary)",
          textTransform: "uppercase",
          marginBottom: 16,
        }}>Contact Us</h2>
        <p style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 17,
          color: "var(--text-secondary)",
          lineHeight: 1.7,
        }}>Questions about our products, orders, or research support? We'll get back to you within 24 hours.</p>
      </div>

      {submitted ? (
        <div style={{
          border: "1px solid rgba(196,30,42,0.4)",
          background: "rgba(17,17,17,0.6)",
          padding: "48px 32px",
          textAlign: "center",
        }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>✓</div>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 16,
            fontWeight: 700,
            color: "var(--text-primary)",
            marginBottom: 12,
          }}>Message Sent</div>
          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 17,
            color: "var(--text-secondary)",
          }}>We'll be in touch within 24 hours.</div>
        </div>
      ) : (
        <form name="contact" method="POST" data-netlify="true" onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <input type="hidden" name="form-name" value="contact" />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
            <div>
              <label style={labelStyle}>Name</label>
              <input required type="text" placeholder="Your name" value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                style={inputStyle}
                onFocus={e => e.target.style.borderColor = "var(--red-primary)"}
                onBlur={e => e.target.style.borderColor = "var(--border)"} />
            </div>
            <div>
              <label style={labelStyle}>Email</label>
              <input required type="email" placeholder="your@email.com" value={form.email}
                onChange={e => setForm({ ...form, email: e.target.value })}
                style={inputStyle}
                onFocus={e => e.target.style.borderColor = "var(--red-primary)"}
                onBlur={e => e.target.style.borderColor = "var(--border)"} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Subject</label>
            <input type="text" placeholder="Order inquiry, product question..." value={form.subject}
              onChange={e => setForm({ ...form, subject: e.target.value })}
              style={inputStyle}
              onFocus={e => e.target.style.borderColor = "var(--red-primary)"}
              onBlur={e => e.target.style.borderColor = "var(--border)"} />
          </div>
          <div>
            <label style={labelStyle}>Message</label>
            <textarea required placeholder="How can we help?" value={form.message}
              onChange={e => setForm({ ...form, message: e.target.value })}
              rows={6}
              style={{ ...inputStyle, resize: "vertical" }}
              onFocus={e => e.target.style.borderColor = "var(--red-primary)"}
              onBlur={e => e.target.style.borderColor = "var(--border)"} />
          </div>
          <button type="submit" disabled={sending} style={{
            padding: "14px 0",
            background: "var(--red-primary)",
            border: "1px solid var(--red-primary)",
            color: "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 13,
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            cursor: sending ? "not-allowed" : "pointer",
            transition: "all 0.2s",
            opacity: sending ? 0.6 : 1,
          }}
            onMouseEnter={e => { if (!sending) { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; } }}
            onMouseLeave={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          >{sending ? "Sending…" : "Send Message"}</button>
        </form>
      )}
    </div>
  );
}

// ─── Cart Page ────────────────────────────────────────────────────────────────

// Discount codes are validated server-side via a Netlify Function that reads
// them from environment variables. Codes are never included in the client
// bundle. See netlify/functions/validate-discount.js.

const CHECKOUT_PAYMENT_OPTIONS = Object.freeze([
  { value: "cashapp", label: CHECKOUT_PAYMENT_METHODS.cashapp, color: "#00D632", background: "rgba(0,214,50,0.1)" },
  { value: "venmo", label: CHECKOUT_PAYMENT_METHODS.venmo, color: "#008CFF", background: "rgba(0,143,227,0.1)" },
  { value: "zelle", label: CHECKOUT_PAYMENT_METHODS.zelle, color: "#8A45D6", background: "rgba(138,69,214,0.12)" },
]);

function CartPage({ cart, setCart }) {
  useRouteMeta("/cart");
  const navigate = useNavigate();
  const { user, profile, isLoggedIn } = useAuth();
  const [step, setStep] = useState("cart"); // cart, info, payment, confirmed
  const [customerInfo, setCustomerInfo] = useState({
    name: "", email: "", phone: "", address: "", city: "", state: "", zip: "",
  });

  const [orderNumber, setOrderNumber] = useState("");
  const [isMobile, setIsMobile] = useState(window.innerWidth < 700);
  const [paymentMethod, setPaymentMethod] = useState("cashapp"); // cashapp | venmo | zelle
  const [confirmedTotal, setConfirmedTotal] = useState(null);
  const [discountInput, setDiscountInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState(null); // { code, type, value, label } — order discount slot
  const [appliedShipping, setAppliedShipping] = useState(null); // { code, type, value, label } — free-shipping slot
  const [discountError, setDiscountError] = useState("");
  const [discountLoading, setDiscountLoading] = useState(false);
  const [researchAcknowledged, setResearchAcknowledged] = useState(false);
  const [orderSubmitting, setOrderSubmitting] = useState(false);
  const [orderSubmitError, setOrderSubmitError] = useState("");
  const [orderReferenceError, setOrderReferenceError] = useState("");
  const [receiptSent, setReceiptSent] = useState(true);
  const [confirmedShipDate, setConfirmedShipDate] = useState(null);
  const availability = useProductAvailability();
  const cartHasBackorder = cart.some(item => {
    const stock = availability?.find(entry => entry.id === item.id);
    return stock && item.qty > stock.available;
  });
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);
  // Re-entry guard. This has to be a ref, not the orderSubmitting state: React
  // batches state updates, so on a fast double-click both handlers would read
  // orderSubmitting as false and both would insert an order. A ref flips
  // synchronously, before the second click can get past it.
  const submittingRef = useRef(false);
  const selectedPayment = CHECKOUT_PAYMENT_OPTIONS.find(option => option.value === paymentMethod)
    || CHECKOUT_PAYMENT_OPTIONS[0];
  const paymentMethodLabel = checkoutPaymentMethodLabel(paymentMethod);

  function startCustomerInfo() {
    // Prefill when the form opens. This preserves anything already typed if
    // the customer returns to the cart and avoids mirroring props in an effect.
    if (profile) {
      setCustomerInfo(prev => ({
        name: prev.name || profile.full_name || "",
        email: prev.email || profile.email || user?.email || "",
        phone: prev.phone || profile.phone || "",
        address: prev.address || profile.address || "",
        city: prev.city || profile.city || "",
        state: prev.state || profile.state || "",
        zip: prev.zip || profile.zip || "",
      }));
    }
    setStep("info");
  }

  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);

  function updateQty(id, delta) {
    setCart(prev => prev
      .map(item => item.id === id ? { ...item, qty: clampQuantity(item.qty + delta) } : item)
      .filter(item => item.qty > 0)
    );
  }

  // Tiered bulk pricing lives in src/data/order-totals.js — one definition
  // shared by this page, the cart popup and the server-side order function.
  const getItemPrice = lineUnitPrice;

  // The figures shown here come from the same function create-order uses to
  // price the order, so what the customer is quoted is what the server records.
  // If these ever disagreed, the customer would be shown one total and charged
  // another.
  const { subtotal, discountAmount, subtotalAfterDiscount, shipping, total } = orderTotals(cart, {
    discount: appliedDiscount,
    freeShipping: !!appliedShipping,
  });

  // Codes that unlock the free-shipping slot instead of the regular discount slot
  // Shared with the server so a code is classified the same way in both places.
  const isShippingDiscount = isShippingDiscountCode;

  async function applyDiscountCode() {
    if (isSaleActive()) {
      setDiscountError(`Discount codes are disabled during the ${SITEWIDE_SALE.headline.toLowerCase().replace(" sitewide", "")}.`);
      return;
    }
    const code = discountInput.trim().toUpperCase();
    if (!code) {
      setDiscountError("Enter a discount code.");
      return;
    }
    if ((appliedDiscount && appliedDiscount.code === code) || (appliedShipping && appliedShipping.code === code)) {
      setDiscountError("That code is already applied.");
      return;
    }
    setDiscountLoading(true);
    setDiscountError("");
    try {
      // Send the access token when signed in. Per-customer single-use codes
      // (the welcome code) are bound to a user_id, so the function can only
      // match one if it knows who is asking. Guests just get the sitewide list.
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      const res = await fetch("/.netlify/functions/validate-discount", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({ valid: false, error: "Could not reach discount service." }));
      if (!res.ok || !data.valid) {
        setDiscountError(data.error || "Invalid discount code.");
        return;
      }
      const appliedCode = {
        code: data.code,
        type: data.type,
        value: data.value,
        label: data.label,
      };
      if (isShippingDiscount(data.code)) {
        if (appliedShipping) {
          setDiscountError("A free-shipping code is already applied.");
          return;
        }
        setAppliedShipping(appliedCode);
      } else {
        if (appliedDiscount) {
          setDiscountError("A discount code is already applied. Remove it before adding another.");
          return;
        }
        setAppliedDiscount(appliedCode);
      }
      setDiscountInput("");
      setDiscountError("");
    } catch (err) {
      console.error("Discount validation error:", err);
      setDiscountError("Could not reach discount service. Try again.");
    } finally {
      setDiscountLoading(false);
    }
  }

  function removeDiscountCode() {
    setAppliedDiscount(null);
    setDiscountError("");
  }
  function removeShippingCode() {
    setAppliedShipping(null);
    setDiscountError("");
  }

  function generateOrderNumber() {
    const date = new Date();
    const y = date.getFullYear().toString().slice(-2);
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    // Six cryptographically random digits replace the old four-digit fallback:
    // with only 9,000 possible values, a same-day collision became likely at
    // modest volume and could make two orders share one reference number.
    if (!globalThis.crypto?.getRandomValues) {
      throw new Error("Secure random-number generation is unavailable.");
    }
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    const rand = 100000 + (buf[0] % 900000);
    return `T1B-${y}${m}${d}-${rand}`;
  }

  function handleCheckout() {
    // Validate fields
    const { name, email, phone, address, city, state, zip } = customerInfo;
    if (!name || !email || !phone || !address || !city || !state || !zip) return;

    let num;
    try {
      num = generateOrderNumber();
    } catch (error) {
      console.error("Order reference generation failed:", error);
      setOrderReferenceError(
        `This browser cannot create a secure order reference. Reload the page or use a current browser; if it continues, email ${CONTACT_EMAIL}.`,
      );
      return;
    }
    setOrderReferenceError("");
    setOrderNumber(num);
    setStep("payment");
  }

  // Opening a payment app must not happen until the order reaches somewhere
  // durable. create-order saves and prices the order, reserves inventory, then
  // sends both emails from that trusted row. The cart is cleared only after the
  // server confirms that the durable order exists.
  async function handlePlaceOrderAndPay() {
    if (submittingRef.current) return;
    if (!orderNumber || cart.length === 0) {
      setOrderSubmitError("Your order details are incomplete. Go back to the cart and try again.");
      return;
    }
    if (!turnstileToken) {
      setOrderSubmitError("Complete the verification check before placing the order.");
      return;
    }
    submittingRef.current = true;
    setOrderSubmitting(true);
    setOrderSubmitError("");

    const { name, email, phone, address, city, state, zip } = customerInfo;
    const discountCodes = [appliedDiscount?.code, appliedShipping?.code].filter(Boolean);

    // ── The order is created and priced by the server. ────────────────────
    // Only product ids and quantities are sent: every figure below comes back
    // from create-order, which recomputes them from the catalog. The function
    // writes through a UNIQUE constraint on order_number, so pressing Confirm
    // again — or after a refresh, which the old in-memory guard could not
    // survive — returns the original order rather than creating a second one.
    let confirmed;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;

      if (!accessToken) {
        navigate(loginUrl("/cart"));
        throw new Error("Please sign in again to place your order.");
      }

      const res = await fetch("/.netlify/functions/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          orderNumber,
          items: cart.map(item => ({ id: item.id, qty: item.qty })),
          customer: { name, email, phone, address, city, state, zip },
          paymentMethod,
          discountCodes,
          researchAcknowledged,
          turnstileToken,
        }),
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error || `order service: HTTP ${res.status}`);
      }
      confirmed = payload;
    } catch (err) {
      console.error("Order save error:", err);
      setOrderSubmitError(
        (err?.message && !/HTTP \d+/.test(err.message) ? `${err.message} ` : "") +
        `We could not save your order, so we have not cleared your cart or opened the payment instructions. Nothing has been lost — ` +
        `press the payment button again to retry. If it keeps failing, email ${CONTACT_EMAIL} quoting ${orderNumber} ` +
        `and we will finish it by hand.`
      );
      submittingRef.current = false;
      setOrderSubmitting(false);
      // Turnstile tokens expire after five minutes and are single-use. Any
      // retry must obtain a fresh token, including when the order service
      // committed but its response was lost.
      setTurnstileToken("");
      setTurnstileReset(value => value + 1);
      return;
    }

    // The order now exists with these figures. Everything downstream quotes
    // the server's numbers, not the browser's.
    const serverTotals = confirmed.totals;
    setReceiptSent(confirmed.receiptSent === true);
    setConfirmedShipDate(confirmed.estimatedShipDate || null);

    submittingRef.current = false;
    setOrderSubmitting(false);
    setConfirmedTotal(serverTotals.total);
    setStep("confirmed");
    setCart([]);

    // Zelle does not provide a dependable web payment link. Keep the customer
    // on the confirmation screen, where the official business QR code and the
    // same-device recipient name are shown after the order is safely stored.
    if (paymentMethod === "zelle") return;

    // Leave for the payment app only after the server has created the order,
    // reserved inventory, and returned its trusted total. The customer no
    // longer has to come back and self-report a payment that staff verifies
    // independently.
    const paymentUrl = paymentMethod === "venmo"
      ? `https://venmo.com/u/TierOneBio?txn=pay&amount=${serverTotals.total.toFixed(2)}&note=${encodeURIComponent(orderNumber)}`
      : `https://cash.app/$TierOneBio/${serverTotals.total.toFixed(2)}`;
    window.location.assign(paymentUrl);
  }

  const inputStyle = {
    width: "100%",
    padding: "12px 16px",
    background: "rgba(17,17,17,0.8)",
    border: "1px solid var(--border)",
    color: "var(--text-primary)",
    fontFamily: "'Rajdhani', sans-serif",
    fontSize: 16,
    outline: "none",
    boxSizing: "border-box",
  };

  const labelStyle = {
    fontFamily: "'Orbitron', sans-serif",
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: "0.15em",
    color: "var(--text-secondary)",
    textTransform: "uppercase",
    marginBottom: 8,
    display: "block",
  };

  const rowStyle = {
    display: "grid",
    gridTemplateColumns: isMobile ? "1fr 120px 80px" : "1fr auto auto",
    alignItems: "center",
    gap: isMobile ? 12 : 24,
    padding: "20px 0",
    borderBottom: "1px solid var(--border)",
  };

  // ─── Order Confirmed Screen ──────────────────────────
  if (step === "confirmed") {
    return (
      <div style={{ maxWidth: 700, margin: "0 auto", padding: "120px 24px 80px", textAlign: "center" }}>
        <div style={{
          border: "1px solid rgba(34,197,94,0.3)",
          background: "rgba(34,197,94,0.03)",
          padding: isMobile ? "32px 12px" : "48px 32px",
          marginBottom: 24,
        }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: "0.15em",
            color: "#22c55e",
            marginBottom: 16,
          }}>ORDER SUBMITTED</div>
          <h2 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: 28,
            color: "var(--text-primary)",
            marginBottom: 12,
          }}>THANK YOU!</h2>
          <p style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 17,
            color: "var(--text-secondary)",
            lineHeight: 1.7,
            marginBottom: 24,
          }}>
            Your order has been received. Please allow up to 24 hours for payment confirmation
            and order processing.
          </p>
          {paymentMethod === "zelle" && (
            <div style={{
              margin: "0 auto 28px",
              padding: isMobile ? "20px 10px" : "24px 20px",
              maxWidth: 470,
              border: "1px solid rgba(138,69,214,0.5)",
              background: "rgba(138,69,214,0.08)",
              textAlign: "left",
            }}>
              <div style={{
                fontFamily: "'Orbitron', sans-serif",
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: "0.12em",
                color: "#b985f4",
                textAlign: "center",
                marginBottom: 12,
              }}>COMPLETE YOUR ZELLE PAYMENT</div>
              <p style={{ margin: "0 0 16px", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 16, lineHeight: 1.6, textAlign: "center" }}>
                Send <strong style={{ color: "var(--text-primary)" }}>${Number(confirmedTotal || 0).toFixed(2)}</strong> to <strong style={{ color: "#b985f4" }}>TIER ONE BIO LLC</strong> and include <strong style={{ color: "var(--text-primary)" }}>{orderNumber}</strong> in the memo.
              </p>
              <div style={{
                width: "min(100%, 360px)",
                aspectRatio: "1 / 1",
                overflow: "hidden",
                position: "relative",
                margin: "0 auto 16px",
                background: "#fff",
                border: "8px solid #fff",
                boxSizing: "border-box",
              }}>
                <img
                  src="/zelle-tier-one-bio-qr.jpg"
                  alt="Zelle QR code for TIER ONE BIO LLC"
                  width="1035"
                  height="1280"
                  style={{ position: "absolute", display: "block", width: "153.33%", maxWidth: "none", height: "auto", left: "-26.67%", top: "-44.44%" }}
                />
              </div>
              <p style={{ margin: 0, color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14, lineHeight: 1.55, textAlign: "center" }}>
                Scan this code from your bank&apos;s Zelle section. If you are paying on this same phone, search for <strong style={{ color: "var(--text-secondary)" }}>TierOneBio</strong> and verify the recipient is <strong style={{ color: "var(--text-secondary)" }}>TIER ONE BIO LLC</strong> before sending.
              </p>
            </div>
          )}
          <div style={{
            padding: "16px 24px",
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.5)",
            display: "inline-block",
            marginBottom: 24,
          }}>
            <div style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 10,
              fontWeight: 600,
              letterSpacing: "0.1em",
              color: "var(--text-dim)",
              marginBottom: 4,
            }}>ORDER NUMBER</div>
            <div style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 22,
              fontWeight: 800,
              color: "var(--red-primary)",
              letterSpacing: "0.05em",
            }}>{orderNumber}</div>
          </div>
          <p style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            color: "var(--text-dim)",
            lineHeight: 1.6,
          }}>
            {confirmedShipDate && <span style={{ display: "block", color: "#fbbf24", marginBottom: 12 }}>On Backorder — estimated ship date: {formatShipDate(confirmedShipDate)}. Your order ships together when stock is available.</span>}
            {receiptSent
              ? "Save your order number for reference. A confirmation has been sent to your email."
              : `Save your order number for reference. Your order is recorded, but we could not send the confirmation email — quote this number to ${CONTACT_EMAIL} if you would like a copy.`}
          </p>
        </div>
        <button onClick={() => { setStep("cart"); navigate("/"); }} style={{
          padding: "14px 36px",
          background: "var(--red-primary)",
          border: "1px solid var(--red-primary)",
          color: "#fff",
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 700,
          fontSize: 13,
          letterSpacing: "0.15em",
          textTransform: "uppercase",
          cursor: "pointer",
          transition: "all 0.2s",
        }}>Continue Shopping</button>
      </div>
    );
  }

  // ─── Payment Screen ──────────────────────────────────
  if (step === "payment") {
    return (
      <div style={{ maxWidth: 700, margin: "0 auto", padding: "120px 24px 80px" }}>
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.2em",
            color: "var(--red-primary)",
            marginBottom: 10,
          }}>STEP 3 OF 3</div>
          <h2 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: 28,
            color: "var(--text-primary)",
          }}>SEND PAYMENT</h2>
        </div>

        <div style={{
          border: "1px solid var(--border)",
          background: "rgba(17,17,17,0.4)",
          padding: "32px",
          marginBottom: 24,
        }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.15em",
            color: "var(--red-primary)",
            marginBottom: 16,
          }}>ORDER SUMMARY</div>
          <p role="status" style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, lineHeight: 1.5, color: cartHasBackorder ? "#fbbf24" : "var(--text-secondary)" }}>
            {cartHasBackorder
              ? `On Backorder — estimated ship date: ${formatShipDate(estimatedBackorderDate())}. Your entire order will ship together when stock arrives.`
              : `If an item is unavailable when your order is placed, we accept it on backorder with an estimated ship date of ${formatShipDate(estimatedBackorderDate())}. Orders ship together; the confirmed estimate appears on your receipt.`}
          </p>
          <div style={{
            padding: "12px 16px",
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.5)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.1em", color: "var(--text-dim)" }}>ORDER NUMBER</span>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 14, fontWeight: 700, color: "var(--red-primary)" }}>{orderNumber}</span>
          </div>
          {appliedDiscount && (
            <>
              <div style={{
                padding: "12px 16px",
                border: "1px solid var(--border)",
                background: "rgba(17,17,17,0.5)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.1em", color: "var(--text-dim)" }}>SUBTOTAL</span>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 14, fontWeight: 700, color: "var(--text-secondary)" }}>${subtotal.toFixed(2)}</span>
              </div>
              <div style={{
                padding: "12px 16px",
                border: "1px solid var(--border)",
                background: "rgba(17,17,17,0.5)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.1em", color: "#22c55e" }}>DISCOUNT ({appliedDiscount.code})</span>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 14, fontWeight: 700, color: "#22c55e" }}>−${discountAmount.toFixed(2)}</span>
              </div>
            </>
          )}
          <div style={{
            padding: "12px 16px",
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.5)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.1em", color: "var(--text-dim)" }}>SHIPPING</span>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 14, fontWeight: 700, color: shipping === 0 ? "#22c55e" : "var(--text-secondary)" }}>
              {shipping === 0 ? "FREE" : `$${shipping.toFixed(2)}`}
            </span>
          </div>
          <div style={{
            padding: "12px 16px",
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.5)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.1em", color: "var(--text-dim)" }}>TOTAL DUE</span>
            <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 20, fontWeight: 800, color: "var(--text-primary)" }}>${total.toFixed(2)}</span>
          </div>
        </div>

        <div style={{
          border: "1px solid rgba(34,197,94,0.3)",
          background: "rgba(34,197,94,0.03)",
          padding: "32px",
          marginBottom: 24,
        }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.15em",
            color: "#22c55e",
            marginBottom: 20,
          }}>PAYMENT INSTRUCTIONS</div>

          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 16,
            color: "var(--text-secondary)",
            lineHeight: 1.8,
            marginBottom: 24,
          }}>
            <p style={{ margin: "0 0 16px", fontWeight: 600, color: "var(--text-primary)", fontSize: 17 }}>Step 1: Copy your order number</p>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "14px 18px",
              border: "1px solid var(--border)",
              background: "rgba(17,17,17,0.5)",
              marginBottom: 20,
            }}>
              <span style={{
                fontFamily: "'Orbitron', sans-serif",
                fontSize: 18,
                fontWeight: 700,
                color: "var(--red-primary)",
                letterSpacing: "0.05em",
              }}>{orderNumber}</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(orderNumber);
                  const btn = document.getElementById("copy-btn");
                  if (btn) { btn.textContent = "Copied!"; setTimeout(() => { btn.textContent = "Copy"; }, 2000); }
                }}
                id="copy-btn"
                style={{
                  background: "transparent",
                  border: "1px solid rgba(34,197,94,0.3)",
                  color: "#22c55e",
                  fontFamily: "'Orbitron', sans-serif",
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.1em",
                  padding: "6px 14px",
                  cursor: "pointer",
                  transition: "all 0.2s",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
                onMouseEnter={e => { e.currentTarget.style.background = "rgba(34,197,94,0.1)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                Copy
              </button>
            </div>

            <p style={{ margin: "0 0 12px", fontWeight: 600, color: "var(--text-primary)", fontSize: 17 }}>Step 2: Choose payment method</p>

            {/* Payment method tabs */}
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: 8, marginBottom: 20 }}>
              {CHECKOUT_PAYMENT_OPTIONS.map(option => {
                const active = paymentMethod === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setPaymentMethod(option.value)}
                    aria-pressed={active}
                    style={{
                      padding: "12px 8px",
                      background: active ? option.background : "transparent",
                      border: active ? `1px solid ${option.color}` : "1px solid var(--border)",
                      color: active ? option.color : "var(--text-secondary)",
                      fontFamily: "'Orbitron', sans-serif",
                      fontWeight: 700,
                      fontSize: 12,
                      letterSpacing: "0.12em",
                      textTransform: "uppercase",
                      cursor: "pointer",
                      transition: "all 0.2s",
                    }}
                  >{option.label}</button>
                );
              })}
            </div>

            {paymentMethod === "cashapp" ? (
              <>
                <p style={{ margin: "0 0 8px" }}>Send <strong style={{ color: "var(--text-primary)" }}>${total.toFixed(2)}</strong> to <strong style={{ color: "#00D632" }}>$TierOneBio</strong></p>
                <p style={{ margin: 0, color: "var(--text-dim)", fontSize: 14 }}>Paste the order number in the Cash App note so we can match your payment.</p>
              </>
            ) : paymentMethod === "venmo" ? (
              <>
                <p style={{ margin: "0 0 8px" }}>Send <strong style={{ color: "var(--text-primary)" }}>${total.toFixed(2)}</strong> to <strong style={{ color: "#008CFF" }}>@TierOneBio</strong></p>
                <p style={{ margin: 0, color: "var(--text-dim)", fontSize: 14 }}>Your order number will be included in the Venmo note automatically.</p>
              </>
            ) : (
              <>
                <p style={{ margin: "0 0 8px" }}>Send <strong style={{ color: "var(--text-primary)" }}>${total.toFixed(2)}</strong> via Zelle to <strong style={{ color: "#b985f4" }}>TIER ONE BIO LLC</strong></p>
                <p style={{ margin: 0, color: "var(--text-dim)", fontSize: 14 }}>Place the order first. The official business QR code and same-device recipient name will appear on the next screen.</p>
              </>
            )}

            <div style={{
              marginTop: 20,
              padding: "14px 16px",
              border: "1px solid rgba(34,197,94,0.45)",
              background: "rgba(34,197,94,0.08)",
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
            }}>
              <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1.3 }}>✓</span>
              <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <strong style={{ color: "#22c55e" }}>Your order is saved first.</strong> The button below {paymentMethod === "zelle" ? "then shows the official Zelle QR code" : `then opens ${paymentMethodLabel}`}. After you send payment, you are finished. We verify every payment ourselves.
              </span>
            </div>
          </div>
        </div>

        {orderSubmitError && (
          <div role="alert" style={{
            marginBottom: 16,
            padding: "14px 16px",
            border: "1px solid var(--red-primary)",
            background: "rgba(196,30,42,0.08)",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            color: "var(--text-primary)",
            lineHeight: 1.6,
          }}>{orderSubmitError}</div>
        )}

        <TurnstileField onToken={setTurnstileToken} resetKey={turnstileReset} />

        <button
          type="button"
          onClick={handlePlaceOrderAndPay}
          disabled={orderSubmitting || !turnstileToken}
          aria-busy={orderSubmitting}
          style={{
            width: "100%",
            padding: "16px 0",
            background: orderSubmitting ? "var(--bg-card-hover)" : selectedPayment.color,
            border: `1px solid ${selectedPayment.color}`,
            color: orderSubmitting ? "var(--text-secondary)" : "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 14,
            letterSpacing: "0.13em",
            textTransform: "uppercase",
            cursor: orderSubmitting ? "wait" : turnstileToken ? "pointer" : "not-allowed",
            opacity: !orderSubmitting && !turnstileToken ? 0.65 : 1,
            transition: "all 0.2s",
            marginBottom: 16,
          }}
        >
          {orderSubmitting
            ? "SAVING YOUR ORDER…"
            : paymentMethod === "zelle"
              ? `${orderSubmitError ? "RETRY & SHOW" : "PLACE ORDER & SHOW"} ZELLE QR`
              : `${orderSubmitError ? "RETRY & OPEN" : "PLACE ORDER & OPEN"} ${paymentMethodLabel.toUpperCase()}`}
        </button>

        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 14,
          color: "var(--text-dim)",
          textAlign: "center",
          lineHeight: 1.6,
        }}>
          Orders are processed within 24 hours of payment confirmation.
          <br />If you have questions, contact us at sales@tierone.bio
        </div>
      </div>
    );
  }

  // ─── Customer Info Screen ────────────────────────────
  if (step === "info") {
    // The research-use acknowledgement is part of the gate, not a footnote. A
    // "research use only" disclaimer that a buyer never has to read or agree to
    // is exactly the arrangement recent FDA warning letters have treated as
    // decorative, so this one has to be ticked before the order can proceed.
    const allFilled = customerInfo.name && customerInfo.email && customerInfo.phone &&
      customerInfo.address && customerInfo.city && customerInfo.state && customerInfo.zip &&
      researchAcknowledged;

    return (
      <div style={{ maxWidth: 700, margin: "0 auto", padding: "120px 24px 80px" }}>
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.2em",
            color: "var(--red-primary)",
            marginBottom: 10,
          }}>STEP 2 OF 3</div>
          <h2 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: 28,
            color: "var(--text-primary)",
          }}>SHIPPING DETAILS</h2>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); if (allFilled) handleCheckout(); }} style={{
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}>
          <div>
            <label style={labelStyle}>Full Name *</label>
            <input
              type="text"
              required
              value={customerInfo.name}
              onChange={e => setCustomerInfo(prev => ({ ...prev, name: e.target.value }))}
              style={inputStyle}
              placeholder="John Doe"
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 20 }}>
            <div>
              <label style={labelStyle}>Email *</label>
              <input
                type="email"
                required
                value={customerInfo.email}
                onChange={e => setCustomerInfo(prev => ({ ...prev, email: e.target.value }))}
                style={inputStyle}
                placeholder="john@example.com"
              />
            </div>
            <div>
              <label style={labelStyle}>Phone *</label>
              <input
                type="tel"
                required
                value={customerInfo.phone}
                onChange={e => setCustomerInfo(prev => ({ ...prev, phone: e.target.value }))}
                style={inputStyle}
                placeholder="(555) 123-4567"
              />
            </div>
          </div>

          <div>
            <label style={labelStyle}>Street Address *</label>
            <input
              type="text"
              required
              value={customerInfo.address}
              onChange={e => setCustomerInfo(prev => ({ ...prev, address: e.target.value }))}
              style={inputStyle}
              placeholder="123 Main St, Apt 4"
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr", gap: 20 }}>
            <div>
              <label style={labelStyle}>City *</label>
              <input
                type="text"
                required
                value={customerInfo.city}
                onChange={e => setCustomerInfo(prev => ({ ...prev, city: e.target.value }))}
                style={inputStyle}
                placeholder="Austin"
              />
            </div>
            <div>
              <label style={labelStyle}>State *</label>
              <input
                type="text"
                required
                value={customerInfo.state}
                onChange={e => setCustomerInfo(prev => ({ ...prev, state: e.target.value }))}
                style={inputStyle}
                placeholder="TX"
              />
            </div>
            <div>
              <label style={labelStyle}>Zip Code *</label>
              <input
                type="text"
                required
                value={customerInfo.zip}
                onChange={e => setCustomerInfo(prev => ({ ...prev, zip: e.target.value }))}
                style={inputStyle}
                placeholder="78701"
              />
            </div>
          </div>

          {/* Order summary */}
          <div style={{
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.4)",
            padding: "20px 24px",
            marginTop: 8,
          }}>
            <div style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.1em",
              color: "var(--text-dim)",
              marginBottom: 12,
            }}>ORDER SUMMARY</div>
            {cart.map(item => {
              const unitPrice = getItemPrice(item);
              const isBulk = item.qty >= 5;
              return (
                <div key={item.id} style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontFamily: "'Rajdhani', sans-serif",
                  fontSize: 15,
                  color: "var(--text-secondary)",
                  padding: "4px 0",
                }}>
                  <span>{item.name} {item.dose} x{item.qty}{isBulk ? " (bulk)" : ""}</span>
                  <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>${(unitPrice * item.qty).toFixed(2)}</span>
                </div>
              );
            })}
            {isSaleActive() && (
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 13,
                padding: "10px 12px",
                marginTop: 12,
                border: "1px solid rgba(196,30,42,0.4)",
                background: "rgba(196,30,42,0.06)",
                gap: 8,
                flexWrap: "wrap",
              }}>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.15em", fontWeight: 700, color: "var(--red-primary)", textTransform: "uppercase" }}>{SITEWIDE_SALE.headline}</span>
                <span style={{ color: "#22c55e", fontWeight: 700 }}>You saved ${(subtotal * SITEWIDE_SALE.percentOff / (100 - SITEWIDE_SALE.percentOff)).toFixed(2)}</span>
              </div>
            )}
            {appliedDiscount && (
              <>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontFamily: "'Rajdhani', sans-serif",
                  fontSize: 15,
                  color: "var(--text-secondary)",
                  padding: "4px 0",
                  borderTop: "1px solid var(--border)",
                  marginTop: 8,
                  paddingTop: 10,
                }}>
                  <span>Subtotal</span>
                  <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>${subtotal.toFixed(2)}</span>
                </div>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontFamily: "'Rajdhani', sans-serif",
                  fontSize: 15,
                  color: "#22c55e",
                  padding: "4px 0",
                }}>
                  <span>Discount ({appliedDiscount.code})</span>
                  <span style={{ fontWeight: 600 }}>−${discountAmount.toFixed(2)}</span>
                </div>
              </>
            )}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              color: "var(--text-secondary)",
              padding: "4px 0",
              borderTop: appliedDiscount ? "none" : "1px solid var(--border)",
              marginTop: appliedDiscount ? 0 : 8,
              paddingTop: appliedDiscount ? 4 : 10,
            }}>
              <span>Shipping</span>
              <span style={{ color: shipping === 0 ? "#22c55e" : "var(--text-primary)", fontWeight: 600 }}>
                {shipping === 0 ? "FREE" : `$${shipping.toFixed(2)}`}
              </span>
            </div>
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              borderTop: "1px solid var(--border)",
              marginTop: 12,
              paddingTop: 12,
            }}>
              <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 12, letterSpacing: "0.1em", color: "var(--text-secondary)" }}>TOTAL</span>
              <span style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 18, fontWeight: 800, color: "var(--text-primary)" }}>${total.toFixed(2)}</span>
            </div>
          </div>

          <label htmlFor="research-acknowledgment" style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            marginTop: 8,
            padding: "16px 18px",
            border: "1px solid var(--border)",
            background: "rgba(17,17,17,0.5)",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            lineHeight: 1.6,
            color: "var(--text-secondary)",
            cursor: "pointer",
          }}>
            <input
              id="research-acknowledgment"
              name="researchUseAcknowledgment"
              type="checkbox"
              required
              checked={researchAcknowledged}
              onChange={e => setResearchAcknowledged(e.target.checked)}
              style={{ width: 20, height: 20, marginTop: 1, accentColor: "var(--red-primary)", flexShrink: 0 }}
            />
            <span>
              I confirm this purchase is solely for in-vitro laboratory research — not for human or
              veterinary use — and I agree to the{" "}
              <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: "var(--red-primary)" }}>Terms of Service</a>.
            </span>
          </label>

          {orderReferenceError && (
            <div role="alert" style={{
              padding: "14px 16px",
              border: "1px solid var(--red-primary)",
              background: "rgba(196,30,42,0.08)",
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              color: "var(--text-primary)",
              lineHeight: 1.6,
            }}>{orderReferenceError}</div>
          )}

          <div style={{ display: "flex", gap: 16, marginTop: 8 }}>
            <button type="button" onClick={() => setStep("cart")} style={{
              flex: 1,
              padding: "14px 0",
              background: "transparent",
              border: "1px solid var(--border)",
              color: "var(--text-secondary)",
              fontFamily: "'Orbitron', sans-serif",
              fontWeight: 700,
              fontSize: 12,
              letterSpacing: "0.15em",
              textTransform: "uppercase",
              cursor: "pointer",
            }}>Back to Cart</button>
            <button type="submit" disabled={!allFilled} style={{
              flex: 2,
              padding: "14px 0",
              background: allFilled ? "var(--red-primary)" : "rgba(196,30,42,0.3)",
              border: "1px solid var(--red-primary)",
              color: allFilled ? "#fff" : "rgba(255,255,255,0.4)",
              fontFamily: "'Orbitron', sans-serif",
              fontWeight: 700,
              fontSize: 13,
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              cursor: allFilled ? "pointer" : "not-allowed",
              transition: "all 0.2s",
            }}>Proceed to Payment</button>
          </div>
        </form>
      </div>
    );
  }

  // ─── Cart Screen (Step 1) ────────────────────────────
  return (
    <div style={{ maxWidth: 800, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>STEP 1 OF 3</div>
        <h2 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: "clamp(24px, 5vw, 42px)",
          color: "var(--text-primary)",
          textTransform: "uppercase",
        }}>YOUR CART</h2>
      </div>

      {cart.length === 0 ? (
        <div style={{
          textAlign: "center",
          border: "1px solid var(--border)",
          background: "rgba(17,17,17,0.4)",
          padding: "64px 32px",
        }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>🛒</div>
          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 18,
            color: "var(--text-secondary)",
            marginBottom: 24,
          }}>Your cart is empty.</div>
          <button onClick={() => { navigate("/"); setTimeout(() => document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth" }), 50); }} style={{
            padding: "12px 32px",
            background: "var(--red-primary)",
            border: "none",
            color: "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
          }}>Browse Products</button>
        </div>
      ) : (
        <>
          <div style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.4)", padding: "0 24px" }}>
            {cart.map(item => {
              const unitPrice = getItemPrice(item);
              const isBulk = item.qty >= 5;
              const tierLabel = item.qty >= 25 ? "25+ TIER" : item.qty >= 10 ? "10+ TIER" : item.qty >= 5 ? "5+ TIER" : null;
              return (
                <div key={item.id} style={rowStyle}>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
                    <div style={{
                      width: 56,
                      height: 56,
                      flexShrink: 0,
                      border: "1px solid var(--border)",
                      background: "#080808",
                      overflow: "hidden",
                    }}>
                      <img
                        src={item.image}
                        alt={productImageAlt(item)}
                        width={PRODUCT_IMAGE_WIDTH}
                        height={PRODUCT_IMAGE_HEIGHT}
                        decoding="async"
                        style={{ width: "100%", height: "100%", objectFit: "contain", padding: 4 }}
                      />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{
                      fontFamily: "'Orbitron', sans-serif",
                      fontSize: 14,
                      fontWeight: 700,
                      color: "var(--text-primary)",
                      marginBottom: 4,
                    }}>{item.name} {item.dose}</div>
                    <div style={{
                      fontFamily: "'Rajdhani', sans-serif",
                      fontSize: 15,
                      color: isBulk ? "var(--red-primary)" : "var(--text-secondary)",
                      fontWeight: isBulk ? 700 : 400,
                    }}>
                      ${unitPrice.toFixed(2)} /vial
                      {tierLabel && <span style={{ fontSize: 12, marginLeft: 8, color: "#22c55e", fontWeight: 700, letterSpacing: "0.05em" }}>{tierLabel}</span>}
                    </div>
                    {!isBulk && item.qty >= 3 && (
                      <div style={{
                        fontFamily: "'Rajdhani', sans-serif",
                        fontSize: 13,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}>Add {5 - item.qty} more for ${catalogPrices(item).bulk}/vial</div>
                    )}
                    {item.qty >= 5 && item.qty < 10 && (
                      <div style={{
                        fontFamily: "'Rajdhani', sans-serif",
                        fontSize: 13,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}>Add {10 - item.qty} more for an extra 5% off</div>
                    )}
                    {item.qty >= 10 && item.qty < 25 && (
                      <div style={{
                        fontFamily: "'Rajdhani', sans-serif",
                        fontSize: 13,
                        color: "var(--text-dim)",
                        marginTop: 2,
                      }}>Add {25 - item.qty} more for an extra 10% off</div>
                    )}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 12, justifySelf: "center" }}>
                    {[[-1,"−"],[1,"+"]].map(([delta, label]) => (
                      <button key={delta} onClick={() => updateQty(item.id, delta)} style={{
                        width: 32, height: 32,
                        background: "transparent",
                        border: "1px solid var(--border)",
                        color: "var(--text-secondary)",
                        fontFamily: "'Rajdhani', sans-serif",
                        fontSize: 18,
                        cursor: "pointer",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        transition: "all 0.2s",
                      }}
                        onMouseEnter={e => { e.target.style.borderColor = "var(--red-primary)"; e.target.style.color = "var(--red-primary)"; }}
                        onMouseLeave={e => { e.target.style.borderColor = "var(--border)"; e.target.style.color = "var(--text-secondary)"; }}
                      >{label}</button>
                    ))}
                    <span style={{
                      fontFamily: "'Orbitron', sans-serif",
                      fontSize: 15,
                      fontWeight: 700,
                      color: "var(--text-primary)",
                      minWidth: 24,
                      textAlign: "center",
                    }}>{item.qty}</span>
                  </div>

                  <div style={{
                    fontFamily: "'Orbitron', sans-serif",
                    fontSize: 16,
                    fontWeight: 700,
                    color: "var(--text-primary)",
                    textAlign: "right",
                  }}>${(unitPrice * item.qty).toFixed(2)}</div>
                </div>
              );
            })}
          </div>

          {isSaleActive() && (
            <p style={{ fontFamily: "'Rajdhani', sans-serif", color: "var(--text-secondary)", fontSize: 16 }}>
              Your {SITEWIDE_SALE.percentOff}% holiday discount is applied automatically. Discount codes are unavailable during the sale.
            </p>
          )}
          {/* Discount code section — hidden while sitewide sale is active */}
          {!isSaleActive() && (
          <div style={{
            padding: "24px 0 8px",
            borderBottom: "1px solid var(--border)",
          }}>
            <div style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.15em",
              color: "var(--text-secondary)",
              textTransform: "uppercase",
              marginBottom: 10,
            }}>Discount Code</div>
            {[
              appliedDiscount && { applied: appliedDiscount, onRemove: removeDiscountCode },
              appliedShipping && { applied: appliedShipping, onRemove: removeShippingCode },
            ].filter(Boolean).map(({ applied, onRemove }) => (
              <div key={applied.code} style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "12px 16px",
                border: "1px solid rgba(34,197,94,0.3)",
                background: "rgba(34,197,94,0.05)",
                marginBottom: 10,
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{
                    fontFamily: "'Orbitron', sans-serif",
                    fontSize: 13,
                    fontWeight: 700,
                    color: "#22c55e",
                    letterSpacing: "0.1em",
                  }}>{applied.code}</span>
                  <span style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 14,
                    color: "var(--text-secondary)",
                  }}>— {applied.label} applied</span>
                </div>
                <button
                  type="button"
                  onClick={onRemove}
                  style={{
                    background: "transparent",
                    border: "1px solid var(--border)",
                    color: "var(--text-secondary)",
                    fontFamily: "'Orbitron', sans-serif",
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.1em",
                    padding: "6px 12px",
                    cursor: "pointer",
                    transition: "all 0.2s",
                  }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = "var(--red-primary)"; e.currentTarget.style.color = "var(--red-primary)"; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.color = "var(--text-secondary)"; }}
                >Remove</button>
              </div>
            ))}
            {(!appliedDiscount || !appliedShipping) && (
              <div style={{ marginBottom: 16, marginTop: (appliedDiscount || appliedShipping) ? 6 : 0 }}>
                <div style={{ display: "flex", gap: 10 }}>
                  <input
                    type="text"
                    value={discountInput}
                    disabled={discountLoading}
                    onChange={e => { setDiscountInput(e.target.value); if (discountError) setDiscountError(""); }}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applyDiscountCode(); } }}
                    placeholder={appliedDiscount ? "Add a free-shipping code" : appliedShipping ? "Add a discount code" : "Enter code"}
                    style={{
                      flex: 1,
                      padding: "12px 16px",
                      background: "rgba(17,17,17,0.8)",
                      border: "1px solid var(--border)",
                      color: "var(--text-primary)",
                      fontFamily: "'Rajdhani', sans-serif",
                      fontSize: 15,
                      outline: "none",
                      letterSpacing: "0.05em",
                      textTransform: "uppercase",
                      boxSizing: "border-box",
                      opacity: discountLoading ? 0.6 : 1,
                    }}
                  />
                  <button
                    type="button"
                    onClick={applyDiscountCode}
                    disabled={discountLoading}
                    style={{
                      padding: "0 22px",
                      background: "transparent",
                      border: "1px solid var(--red-primary)",
                      color: "var(--red-primary)",
                      fontFamily: "'Orbitron', sans-serif",
                      fontSize: 12,
                      fontWeight: 700,
                      letterSpacing: "0.15em",
                      textTransform: "uppercase",
                      cursor: discountLoading ? "not-allowed" : "pointer",
                      transition: "all 0.2s",
                      opacity: discountLoading ? 0.6 : 1,
                    }}
                    onMouseEnter={e => { if (!discountLoading) { e.currentTarget.style.background = "var(--red-primary)"; e.currentTarget.style.color = "#fff"; } }}
                    onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--red-primary)"; }}
                  >{discountLoading ? "Checking…" : "Apply"}</button>
                </div>
                {discountError && (
                  <div style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 13,
                    color: "var(--red-primary)",
                    marginTop: 8,
                  }}>{discountError}</div>
                )}
              </div>
            )}
          </div>
          )}

          <div style={{
            padding: "20px 0 8px",
          }}>
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              color: "var(--text-secondary)",
              paddingBottom: 8,
            }}>
              <span>Subtotal</span>
              <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>${subtotal.toFixed(2)}</span>
            </div>
            {appliedDiscount && (
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 15,
                color: "#22c55e",
                paddingBottom: 8,
              }}>
                <span>Discount ({appliedDiscount.code})</span>
                <span style={{ fontWeight: 600 }}>−${discountAmount.toFixed(2)}</span>
              </div>
            )}
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontFamily: "'Rajdhani', sans-serif",
              fontSize: 15,
              color: "var(--text-secondary)",
              paddingBottom: 8,
            }}>
              <span>Shipping</span>
              <span style={{ color: shipping === 0 ? "#22c55e" : "var(--text-primary)", fontWeight: 600 }}>
                {shipping === 0 ? "FREE" : `$${shipping.toFixed(2)}`}
              </span>
            </div>
            {shipping > 0 && subtotalAfterDiscount < FREE_SHIPPING_THRESHOLD && (
              <div style={{
                fontFamily: "'Rajdhani', sans-serif",
                fontSize: 13,
                color: "var(--text-dim)",
                fontStyle: "italic",
              }}>Add ${(FREE_SHIPPING_THRESHOLD - subtotalAfterDiscount).toFixed(2)} more for free shipping</div>
            )}
          </div>

          <div style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 0 24px",
            borderTop: "1px solid var(--border)",
            borderBottom: "1px solid var(--border)",
            marginBottom: 32,
          }}>
            <span style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 13,
              letterSpacing: "0.1em",
              color: "var(--text-secondary)",
              textTransform: "uppercase",
            }}>Total</span>
            <span style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 24,
              fontWeight: 700,
              color: "var(--text-primary)",
            }}>${total.toFixed(2)}</span>
          </div>

          {/* Signed-in customer details */}
          {isLoggedIn ? (
            <div style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "12px 16px",
              marginBottom: 16,
              border: "1px solid rgba(34,197,94,0.3)",
              background: "rgba(34,197,94,0.05)",
            }}>
              <span style={{ color: "#22c55e", fontSize: 16 }}>✓</span>
              <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, color: "var(--text-secondary)" }}>
                Signed in as <strong style={{ color: "var(--text-primary)" }}>{user.email}</strong> — your shipping details are pre-filled and this order will be saved to your account.
              </span>
            </div>
          ) : null}

          {isLoggedIn && (
            <button onClick={startCustomerInfo} style={{
              width: "100%",
              padding: "16px 0",
              background: "var(--red-primary)",
              border: "1px solid var(--red-primary)",
              color: "#fff",
              fontFamily: "'Orbitron', sans-serif",
              fontWeight: 700,
              fontSize: 14,
              letterSpacing: "0.2em",
              textTransform: "uppercase",
              cursor: "pointer",
              transition: "all 0.2s",
              marginBottom: 16,
            }}
              onMouseEnter={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
              onMouseLeave={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
            >PROCEED TO CHECKOUT</button>
          )}

          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 13,
            color: "var(--text-secondary)",
            textAlign: "center",
            opacity: 0.7,
          }}>All products sold for research use only. Not for human consumption.</div>
        </>
      )}
    </div>
  );
}

// ─── Lab Results Page ─────────────────────────────────────────────────────────

function LabResultsPage() {
  useRouteMeta("/lab-results");
  const [searchParams] = useSearchParams();
  const [isMobile, setIsMobile] = useState(window.innerWidth < 700);

  // Auto-expand product if navigated from a product page. Only a summary that
  // survives the quantity check can be auto-opened — otherwise a link from a
  // withheld product would expand an empty panel.
  const productParam = searchParams.get("product");
  const doseParam = searchParams.get("dose");
  const [expandedProduct, setExpandedProduct] = useState(() => {
    if (!productParam) return null;
    if (!getLabResults(productParam, doseParam)) return null;
    const doseKey = doseParam ? `${productParam} ${doseParam}` : productParam;
    return LAB_RESULTS[doseKey] ? doseKey : productParam;
  });

  // Scroll to the summary the customer arrived for. Deliberately mount-only:
  // it reacts to the ?product= parameter in the URL, not to the accordion being
  // opened by hand afterwards — re-running it on every toggle would yank the
  // page around under someone who is just browsing.
  const arrivedExpanded = useRef(expandedProduct);
  useEffect(() => {
    const target = arrivedExpanded.current;
    if (!target) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(`coa-${target}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Build the list of products whose summary actually describes the vial being
  // sold. getLabResults() applies the quantity reconciliation, so anything it
  // refuses is listed separately below as under re-verification rather than
  // being quietly dropped.
  const uniqueProducts = [];
  const withheld = [];
  const seen = new Set();
  PRODUCTS.forEach(p => {
    const doseKey = `${p.name} ${p.dose}`;
    const hasDoseEntry = !!LAB_RESULTS[doseKey];
    const coaKey = hasDoseEntry ? doseKey : p.name;
    if (seen.has(coaKey)) return;
    seen.add(coaKey);
    const displayName = hasDoseEntry ? `${p.name} — ${p.dose}` : p.name;
    if (getLabResults(p.name, p.dose)) {
      uniqueProducts.push({ ...p, coaKey, displayName });
    } else if (isLabResultWithheld(p.name, p.dose)) {
      withheld.push({ ...p, coaKey, displayName: `${p.name} — ${p.dose}` });
    }
  });

  return (
    <div style={{ paddingTop: 100, paddingBottom: 80, maxWidth: 1100, margin: "0 auto", padding: "100px 24px 80px" }}>
      {/* Page header */}
      <div style={{ textAlign: "center", marginBottom: 48 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>QUALITY ASSURANCE</div>
        <h1 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: isMobile ? 24 : 32,
          letterSpacing: "0.05em",
          marginBottom: 16,
        }}>CERTIFICATES OF ANALYSIS</h1>
        <p style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 17,
          fontWeight: 500,
          color: "var(--text-secondary)",
          maxWidth: 650,
          margin: "0 auto",
          lineHeight: 1.7,
        }}>
          Analytical summaries for the lots currently in stock. Each one is published only
          where the tested vial quantity matches the product it is attached to; anything that
          does not reconcile is withheld until the original report has been re-checked.
        </p>
      </div>

      {/* Product COA list */}
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {uniqueProducts.map(product => {
          const coa = LAB_RESULTS[product.coaKey];
          if (!coa) return null;
          const isExpanded = expandedProduct === product.coaKey;

          return (
            <div key={product.coaKey} id={`coa-${product.coaKey}`} style={{
              border: isExpanded ? "1px solid rgba(196,30,42,0.4)" : "1px solid var(--border)",
              background: "var(--bg-card)",
              transition: "all 0.3s ease",
            }}>
              {/* Header row. A real <button> so it is reachable by Tab and
                  operable with Enter/Space, and so screen readers announce the
                  expanded state. */}
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={`coa-panel-${product.coaKey}`}
                onClick={() => setExpandedProduct(isExpanded ? null : product.coaKey)}
                style={{
                  display: "flex",
                  alignItems: isMobile ? "stretch" : "center",
                  flexDirection: isMobile ? "column" : "row",
                  justifyContent: "space-between",
                  padding: isMobile ? "16px 16px" : "18px 28px",
                  cursor: "pointer",
                  gap: isMobile ? 12 : 16,
                  width: "100%",
                  background: "none",
                  border: "none",
                  color: "inherit",
                  textAlign: "left",
                  font: "inherit",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 16, flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontFamily: "'Orbitron', sans-serif",
                    fontWeight: 700,
                    fontSize: isMobile ? 14 : 16,
                    letterSpacing: "0.03em",
                    whiteSpace: isMobile ? "normal" : "nowrap",
                    overflow: isMobile ? "visible" : "hidden",
                    textOverflow: isMobile ? "clip" : "ellipsis",
                    lineHeight: 1.35,
                  }}>{product.displayName}</div>
                  <div style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 13,
                    color: "var(--text-dim)",
                    whiteSpace: "nowrap",
                    display: isMobile ? "none" : "block",
                  }}>Lot: {coa.lotNumber}</div>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: isMobile ? "space-between" : "flex-start", gap: 16, flexShrink: 0, width: isMobile ? "100%" : "auto" }}>
                  <span style={{
                    fontFamily: "'Orbitron', sans-serif",
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: "0.1em",
                    padding: "4px 12px",
                    background: "rgba(34,197,94,0.1)",
                    border: "1px solid rgba(34,197,94,0.3)",
                    color: "#22c55e",
                  }}>{isMobile ? "PASSED" : "ALL TESTS PASSED"}</span>
                  <span style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 20,
                    color: "var(--text-secondary)",
                    transition: "transform 0.3s",
                    transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                    display: "inline-block",
                  }}>&#9660;</span>
                </div>
              </button>

              {/* Expanded COA details */}
              {isExpanded && (
                <div id={`coa-panel-${product.coaKey}`} style={{
                  borderTop: "1px solid var(--border)",
                  padding: isMobile ? "20px 16px" : "28px 28px",
                  animation: "fadeIn 0.25s ease-out",
                }}>
                  {/* COA header info */}
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr",
                    gap: 16,
                    marginBottom: 24,
                  }}>
                    {[
                      { label: "LOT NUMBER", value: coa.lotNumber },
                      { label: "DATE ANALYZED", value: coa.dateAnalyzed },
                      { label: "MOLECULAR WEIGHT", value: coa.molecularWeight },
                    ].map((item, i) => (
                      <div key={i} style={{
                        padding: "12px 16px",
                        border: "1px solid var(--border)",
                        background: "rgba(17,17,17,0.5)",
                      }}>
                        <div style={{
                          fontFamily: "'Orbitron', sans-serif",
                          fontSize: 10,
                          fontWeight: 600,
                          letterSpacing: "0.1em",
                          color: "var(--text-dim)",
                          marginBottom: 4,
                        }}>{item.label}</div>
                        <div style={{
                          fontFamily: "'Rajdhani', sans-serif",
                          fontSize: 15,
                          fontWeight: 600,
                          color: "var(--text-primary)",
                        }}>{item.value}</div>
                      </div>
                    ))}
                  </div>

                  {/* Results table */}
                  <div style={{ overflowX: "auto" }}>
                    <table style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontFamily: "'Rajdhani', sans-serif",
                      fontSize: isMobile ? 13 : 15,
                    }}>
                      <thead>
                        <tr style={{ borderBottom: "2px solid rgba(196,30,42,0.3)" }}>
                          {["Test", "Method", "Specification", "Result", "Status"].map(h => (
                            <th key={h} style={{
                              fontFamily: "'Orbitron', sans-serif",
                              fontSize: isMobile ? 9 : 10,
                              fontWeight: 700,
                              letterSpacing: "0.1em",
                              color: "var(--text-dim)",
                              textAlign: "left",
                              padding: "8px 12px",
                              whiteSpace: "nowrap",
                            }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {coa.tests.map((t, i) => (
                          <tr key={i} style={{
                            borderBottom: "1px solid rgba(255,255,255,0.05)",
                          }}>
                            <td style={{
                              padding: "10px 12px",
                              fontWeight: 600,
                              color: "var(--text-primary)",
                              whiteSpace: isMobile ? "normal" : "nowrap",
                            }}>{t.test}</td>
                            <td style={{
                              padding: "10px 12px",
                              color: "var(--text-secondary)",
                            }}>{t.method}</td>
                            <td style={{
                              padding: "10px 12px",
                              color: "var(--text-secondary)",
                            }}>{t.specification}</td>
                            <td style={{
                              padding: "10px 12px",
                              color: "var(--text-primary)",
                              fontWeight: 600,
                            }}>{t.result}</td>
                            <td style={{ padding: "10px 12px" }}>
                              <span style={{
                                fontFamily: "'Orbitron', sans-serif",
                                fontSize: 10,
                                fontWeight: 700,
                                letterSpacing: "0.05em",
                                padding: "3px 8px",
                                background: t.pass ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)",
                                border: t.pass ? "1px solid rgba(34,197,94,0.3)" : "1px solid rgba(239,68,68,0.3)",
                                color: t.pass ? "#22c55e" : "#ef4444",
                              }}>{t.pass ? "PASS" : "FAIL"}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* COA footer */}
                  <div style={{
                    marginTop: 20,
                    padding: "14px 18px",
                    border: "1px solid rgba(34,197,94,0.15)",
                    background: "rgba(34,197,94,0.03)",
                    display: "flex",
                    alignItems: isMobile ? "flex-start" : "center",
                    justifyContent: "space-between",
                    flexDirection: isMobile ? "column" : "row",
                    gap: 12,
                  }}>
                    <div>
                      <div style={{
                        fontFamily: "'Orbitron', sans-serif",
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: "0.1em",
                        color: "#22c55e",
                        marginBottom: 4,
                      }}>OVERALL RESULT: PASS</div>
                      <div style={{
                        fontFamily: "'Rajdhani', sans-serif",
                        fontSize: 14,
                        color: "var(--text-secondary)",
                      }}>All specifications met. Product released for distribution.</div>
                    </div>
                    <div style={{
                      fontFamily: "'Rajdhani', sans-serif",
                      fontSize: 13,
                      color: "var(--text-dim)",
                      whiteSpace: "nowrap",
                    }}>Analyzed: {coa.dateAnalyzed}</div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Summaries that do not reconcile with the product they belong to. Saying
          so plainly is the honest option — and it is far better for trust than
          a page that silently has gaps in it. */}
      {withheld.length > 0 && (
        <div style={{
          marginTop: 32,
          padding: "20px 24px",
          border: "1px solid rgba(196,30,42,0.25)",
          background: "rgba(196,30,42,0.04)",
        }}>
          <h2 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "0.12em",
            color: "var(--red-primary)",
            marginBottom: 10,
            textTransform: "uppercase",
          }}>Under re-verification</h2>
          <p style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            color: "var(--text-secondary)",
            lineHeight: 1.7,
            marginBottom: 12,
          }}>
            The analytical summary we hold for these compounds records a different vial
            quantity than the product listing. Rather than show a report that may belong to
            another lot, we are withholding it until the original laboratory document has been
            re-checked and the lot mapping corrected. Email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: "var(--red-primary)" }}>{CONTACT_EMAIL}</a>{" "}
            if you need the report for a specific lot in the meantime.
          </p>
          <ul style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            color: "var(--text-primary)",
            lineHeight: 1.8,
            paddingLeft: 20,
          }}>
            {withheld.map(p => <li key={p.coaKey}>{p.displayName}</li>)}
          </ul>
        </div>
      )}

      {/* Bottom disclaimer */}
      <div style={{
        marginTop: 48,
        padding: "18px 24px",
        border: "1px solid rgba(196,30,42,0.15)",
        background: "rgba(196,30,42,0.03)",
        textAlign: "center",
      }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.1em",
          color: "var(--red-primary)",
          marginBottom: 8,
        }}>ABOUT THESE RESULTS</div>
        <div style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 15,
          color: "var(--text-secondary)",
          lineHeight: 1.7,
          maxWidth: 700,
          margin: "0 auto",
        }}>
          The figures above are summaries of the analytical testing held for the most recent
          production lot of each compound. They are not a substitute for the original
          laboratory-issued report; request the signed document for a specific lot number at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: "var(--red-primary)" }}>{CONTACT_EMAIL}</a>.
        </div>
      </div>
    </div>
  );
}

// ─── Auth Page (Sign In / Create Account) ─────────────────────────────────────

const AUTH_INPUT_STYLE = {
  width: "100%",
  padding: "12px 16px",
  background: "rgba(17,17,17,0.8)",
  border: "1px solid var(--border)",
  color: "var(--text-primary)",
  fontFamily: "'Rajdhani', sans-serif",
  fontSize: 16,
  outline: "none",
  boxSizing: "border-box",
};
const AUTH_LABEL_STYLE = {
  fontFamily: "'Orbitron', sans-serif",
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: "0.15em",
  color: "var(--text-secondary)",
  textTransform: "uppercase",
  marginBottom: 8,
  display: "block",
};

function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { signIn, signUp, resetPassword, resendConfirmation, isLoggedIn, loading: authLoading } = useAuth();
  const isSignup = location.pathname === "/signup";
  // Only allow same-site paths. A value like "//evil.com" or "https://evil.com"
  // would otherwise send a just-authenticated customer off to a phishing page.
  const rawRedirect = searchParams.get("redirect") || "/account";
  const redirectTo = safeReturnPath(rawRedirect);
  useRouteMeta(isSignup ? "/signup" : "/login");

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [stateField, setStateField] = useState("");
  const [zip, setZip] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resetting, setResetting] = useState(false);
  // Set when the customer arrived here from a dead confirmation link.
  const authError = searchParams.get("auth_error");
  const linkExpired = !!authError && /expired|invalid|access_denied/i.test(authError);
  // Set when a resent confirmation link was followed successfully.
  const justConfirmed = searchParams.get("confirmed") === "1";
  const [isMobile, setIsMobile] = useState(window.innerWidth < 700);
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);

  // Already signed in → skip straight to the intended destination.
  useEffect(() => {
    if (!authLoading && isLoggedIn) navigate(redirectTo, { replace: true });
  }, [authLoading, isLoggedIn, navigate, redirectTo]);

  // Turn a raw auth error into something a customer can actually read.
  function cleanAuthError(err) {
    const raw = (err && typeof err.message === "string") ? err.message.trim() : "";
    // A 504 gateway timeout surfaces as an empty "{}" body — almost always the
    // confirmation email hanging on a misconfigured SMTP server.
    if (!raw || raw === "{}" || /timed out|deadline exceeded|gateway|504/i.test(raw)) {
      return "We couldn't finish creating your account just now — the server timed out. Please try again in a moment.";
    }
    if (/rate limit/i.test(raw)) {
      return "Too many attempts right now. Please wait a minute and try again.";
    }
    return raw;
  }

  async function handleResend() {
    if (resending || !email) return;
    setResending(true);
    setError(""); setNotice("");
    try {
      const { error } = await resendConfirmation(email.trim());
      if (error) setError(cleanAuthError(error));
      else setNotice("Sent. Check your inbox for a new confirmation link — it expires in a few hours, so try to click it soon.");
    } catch (err) {
      setError(cleanAuthError(err));
    } finally {
      setResending(false);
    }
  }

  async function handlePasswordReset() {
    if (resetting) return;
    setError(""); setNotice("");
    if (!email.trim()) { setError("Enter your email address first."); return; }
    setResetting(true);
    try {
      const { error } = await resetPassword(email.trim());
      if (error) setError(cleanAuthError(error));
      else setNotice("If an account exists for that email, we've sent a password reset link. Check your inbox and spam folder.");
    } catch (err) {
      setError(cleanAuthError(err));
    } finally {
      setResetting(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(""); setNotice("");
    if (!email || !password) { setError("Enter your email and password."); return; }
    if (isSignup) {
      // Mirrors the minimum length enforced by Supabase Auth. This check is for
      // fast feedback only — the server-side setting is what actually enforces it.
      if (password.length < 10) { setError("Password must be at least 10 characters."); return; }
      if (!fullName || !phone || !address || !city || !stateField || !zip) {
        setError("Please fill in all fields."); return;
      }
    }
    setSubmitting(true);
    try {
      if (isSignup) {
        const { data, error } = await signUp(email, password, {
          full_name: fullName, phone, address, city, state: stateField, zip,
        });
        if (error) setError(cleanAuthError(error));
        else if (data.session) navigate(redirectTo, { replace: true });
        else setNotice("Account created! Check your email to confirm your address, then sign in.");
      } else {
        const { error } = await signIn(email, password);
        if (error) setError(cleanAuthError(error));
        else navigate(redirectTo, { replace: true });
      }
    } catch (err) {
      setError(cleanAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const otherPath = (isSignup ? "/login" : "/signup") + (searchParams.get("redirect") ? `?redirect=${encodeURIComponent(redirectTo)}` : "");

  return (
    <div style={{ maxWidth: isSignup ? 700 : 460, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>{isSignup ? "JOIN TIER ONE" : "WELCOME BACK"}</div>
        <h2 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 28,
          color: "var(--text-primary)",
        }}>{isSignup ? "CREATE ACCOUNT" : "SIGN IN"}</h2>
        {requiresLogin(redirectTo) && (
          <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, color: "var(--text-secondary)", lineHeight: 1.6, marginTop: 16 }}>
            Sign in or create an account to view our catalog, product details, and laboratory resources. After signing in, you’ll return to the page you requested.
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        {isSignup ? (
          <>
            {/* Mirrors the checkout shipping form so the experience stays consistent */}
            <div>
              <label htmlFor="auth-fullName" style={AUTH_LABEL_STYLE}>Full Name *</label>
              <input type="text" id="auth-fullName" required value={fullName} onChange={e => setFullName(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="John Doe" autoComplete="name" />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 18 }}>
              <div>
                <label htmlFor="auth-email" style={AUTH_LABEL_STYLE}>Email *</label>
                <input type="email" id="auth-email" required value={email} onChange={e => setEmail(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="john@example.com" autoComplete="email" />
              </div>
              <div>
                <label htmlFor="auth-phone" style={AUTH_LABEL_STYLE}>Phone *</label>
                <input type="tel" id="auth-phone" required value={phone} onChange={e => setPhone(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="(555) 123-4567" autoComplete="tel" />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" style={AUTH_LABEL_STYLE}>Password *</label>
              <input type="password" id="auth-password" required value={password} onChange={e => setPassword(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="At least 10 characters" autoComplete="new-password" />
            </div>

            <div>
              <label htmlFor="auth-address" style={AUTH_LABEL_STYLE}>Street Address *</label>
              <input type="text" id="auth-address" required value={address} onChange={e => setAddress(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="123 Main St, Apt 4" autoComplete="street-address" />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr", gap: 18 }}>
              <div>
                <label htmlFor="auth-city" style={AUTH_LABEL_STYLE}>City *</label>
                <input type="text" id="auth-city" required value={city} onChange={e => setCity(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="Austin" autoComplete="address-level2" />
              </div>
              <div>
                <label htmlFor="auth-stateField" style={AUTH_LABEL_STYLE}>State *</label>
                <input type="text" id="auth-stateField" required value={stateField} onChange={e => setStateField(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="TX" autoComplete="address-level1" />
              </div>
              <div>
                <label htmlFor="auth-zip" style={AUTH_LABEL_STYLE}>Zip Code *</label>
                <input type="text" id="auth-zip" required value={zip} onChange={e => setZip(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="78701" autoComplete="postal-code" />
              </div>
            </div>
          </>
        ) : (
          <>
            <div>
              <label htmlFor="auth-email" style={AUTH_LABEL_STYLE}>Email *</label>
              <input type="email" id="auth-email" required value={email} onChange={e => setEmail(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="john@example.com" autoComplete="email" />
            </div>
            <div>
              <label htmlFor="auth-password" style={AUTH_LABEL_STYLE}>Password *</label>
              <input type="password" id="auth-password" required value={password} onChange={e => setPassword(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="Your password" autoComplete="current-password" />
              <button type="button" onClick={handlePasswordReset} disabled={resetting} style={{ background: "none", border: 0, padding: "8px 0 0", color: "var(--red-primary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14, fontWeight: 600, cursor: resetting ? "not-allowed" : "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
                {resetting ? "Sending reset link…" : "Forgot your password?"}
              </button>
            </div>
          </>
        )}

        {justConfirmed && !notice && !error && (
          <div style={{ padding: "10px 14px", border: "1px solid rgba(34,197,94,0.5)", background: "rgba(34,197,94,0.08)", color: "#22c55e", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
            Email confirmed. Sign in below to continue.
          </div>
        )}
        {linkExpired && !notice && (
          <div style={{ padding: "14px 16px", border: "1px solid rgba(196,30,42,0.5)", background: "rgba(196,30,42,0.08)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14, lineHeight: 1.6 }}>
            <div style={{ color: "#ff6b6b", fontWeight: 700, marginBottom: 6 }}>That confirmation link has expired</div>
            <div style={{ color: "var(--text-secondary)", marginBottom: 12 }}>
              Confirmation links are single-use and time-limited. Enter your email below and we&rsquo;ll send you a fresh one.
            </div>
            <button
              type="button"
              disabled={resending || !email}
              onClick={handleResend}
              style={{
                padding: "10px 18px",
                background: "transparent",
                border: "1px solid var(--red-primary)",
                color: "var(--red-primary)",
                fontFamily: "'Orbitron', sans-serif",
                fontWeight: 700,
                fontSize: 11,
                letterSpacing: "0.12em",
                textTransform: "uppercase",
                cursor: (resending || !email) ? "not-allowed" : "pointer",
                opacity: (resending || !email) ? 0.5 : 1,
              }}
            >{resending ? "Sending…" : "Resend confirmation email"}</button>
            {!email && (
              <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 8 }}>Enter your email address above first.</div>
            )}
          </div>
        )}
        {error && (
          <div style={{ padding: "10px 14px", border: "1px solid rgba(196,30,42,0.5)", background: "rgba(196,30,42,0.08)", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{error}</div>
        )}
        {notice && (
          <div style={{ padding: "10px 14px", border: "1px solid rgba(34,197,94,0.5)", background: "rgba(34,197,94,0.08)", color: "#22c55e", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{notice}</div>
        )}

        <button type="submit" disabled={submitting} style={{
          width: "100%",
          padding: "16px 0",
          background: submitting ? "rgba(196,30,42,0.3)" : "var(--red-primary)",
          border: "1px solid var(--red-primary)",
          color: "#fff",
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 700,
          fontSize: 14,
          letterSpacing: "0.2em",
          textTransform: "uppercase",
          cursor: submitting ? "not-allowed" : "pointer",
          transition: "all 0.2s",
        }}>{submitting ? "Please wait…" : isSignup ? "Create Account" : "Sign In"}</button>
      </form>

      <div style={{ textAlign: "center", marginTop: 24, fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-secondary)" }}>
        {isSignup ? "Already have an account? " : "Don't have an account? "}
        <Link to={otherPath} style={{ color: "var(--red-primary)", fontWeight: 600, textDecoration: "underline", textUnderlineOffset: 3 }}>
          {isSignup ? "Sign in" : "Create one"}
        </Link>
      </div>
      <p style={{ textAlign: "center", marginTop: 20, fontSize: 15, color: "var(--text-secondary)" }}>
        <Link to="/terms" style={{ color: "inherit" }}>Terms of Service</Link>{" · "}
        <Link to="/privacy" style={{ color: "inherit" }}>Privacy Policy</Link>
      </p>
    </div>
  );
}

function ResetPasswordPage() {
  const navigate = useNavigate();
  const { isLoggedIn, loading: authLoading, updatePassword } = useAuth();
  useRouteMeta("/reset-password");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [complete, setComplete] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (password.length < 10) { setError("Password must be at least 10 characters."); return; }
    if (password !== confirmPassword) { setError("The passwords do not match."); return; }
    setSubmitting(true);
    const { error: updateError } = await updatePassword(password);
    setSubmitting(false);
    if (updateError) { setError(updateError.message || "We couldn't update your password. Please request a new reset link."); return; }
    setComplete(true);
  }

  return (
    <div style={{ maxWidth: 460, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 600, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 10 }}>ACCOUNT SECURITY</div>
        <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 28, color: "var(--text-primary)" }}>SET NEW PASSWORD</h2>
      </div>
      {authLoading ? (
        <p style={{ textAlign: "center", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif" }}>Checking your reset link…</p>
      ) : complete ? (
        <div style={{ textAlign: "center" }}>
          <div style={{ padding: "12px 14px", marginBottom: 20, border: "1px solid rgba(34,197,94,0.5)", background: "rgba(34,197,94,0.08)", color: "#22c55e", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}>Your password has been updated.</div>
          <button type="button" onClick={() => navigate("/account", { replace: true })} style={{ padding: "14px 30px", background: "var(--red-primary)", border: "1px solid var(--red-primary)", color: "#fff", fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer" }}>Go to My Account</button>
        </div>
      ) : !isLoggedIn ? (
        <div style={{ textAlign: "center", fontFamily: "'Rajdhani', sans-serif" }}>
          <div style={{ padding: "12px 14px", marginBottom: 20, border: "1px solid rgba(196,30,42,0.5)", background: "rgba(196,30,42,0.08)", color: "#ff6b6b", fontSize: 15 }}>This reset link is invalid or has expired. Request a new one from the sign-in page.</div>
          <button type="button" onClick={() => navigate("/login")} style={{ background: "none", border: 0, color: "var(--red-primary)", fontSize: 15, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>Back to sign in</button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div><label style={AUTH_LABEL_STYLE}>New Password *</label><input type="password" required value={password} onChange={e => setPassword(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="At least 10 characters" autoComplete="new-password" /></div>
          <div><label style={AUTH_LABEL_STYLE}>Confirm New Password *</label><input type="password" required value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} style={AUTH_INPUT_STYLE} placeholder="Enter it again" autoComplete="new-password" /></div>
          {error && <div style={{ padding: "10px 14px", border: "1px solid rgba(196,30,42,0.5)", background: "rgba(196,30,42,0.08)", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{error}</div>}
          <button type="submit" disabled={submitting} style={{ width: "100%", padding: "16px 0", background: submitting ? "rgba(196,30,42,0.3)" : "var(--red-primary)", border: "1px solid var(--red-primary)", color: "#fff", fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: "0.2em", textTransform: "uppercase", cursor: submitting ? "not-allowed" : "pointer" }}>{submitting ? "Updating…" : "Update Password"}</button>
        </form>
      )}
    </div>
  );
}

// ─── Staff Order Management ───────────────────────────────────────────────────

function packingPrinterUiStatus(readiness, canOpenPdf) {
  const browserFallback = canOpenPdf
    ? " Use Open PDF to print through the browser instead."
    : " Reconnect it before trying Print Packing Slip again.";
  if (!readiness) {
    return {
      unavailable: false,
      color: "var(--text-dim)",
      text: "Checking the packing-slip printer…",
    };
  }
  if (readiness.available === true) {
    return {
      unavailable: false,
      color: "#22c55e",
      text: "The packing-slip printer and its PrintNode computer are online.",
    };
  }
  if (readiness.available === null) {
    return {
      unavailable: false,
      color: "#f59e0b",
      text: `The packing-slip printer status could not be checked. Print Packing Slip is still available.${canOpenPdf ? " If it fails, use Open PDF to print through the browser." : ""}`,
    };
  }

  const message = readiness.reason === "computer_disconnected"
    ? "The PrintNode computer for packing slips is disconnected. Open PrintNode on that computer and wait for it to reconnect."
    : readiness.reason === "printer_offline"
      ? "The packing-slip printer is offline. Turn it on and wait for it to show online in PrintNode."
      : readiness.reason === "printer_missing"
        ? "PrintNode cannot find the configured packing-slip printer. Check the fulfillment printer setting."
        : readiness.reason === "authentication_failed"
          ? "The saved PrintNode connection needs attention. Check its API key in Netlify."
          : "The packing-slip printer is not configured in PrintNode.";
  return {
    unavailable: true,
    color: "#ff6b6b",
    text: `${message}${browserFallback} Use Refresh above to check it again.`,
  };
}

function AdminOrdersPage() {
  const navigate = useNavigate();
  const { user, session, isLoggedIn, loading: authLoading } = useAuth();
  const canManageOrders = hasOrderManagerRole(user);
  const accessToken = session?.access_token || "";
  useRouteMeta("/admin/orders", { revealStaffTitle: !authLoading && canManageOrders });

  const [orders, setOrders] = useState([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [searchInput, setSearchInput] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [searchQuery, setSearchQuery] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [nextCursor, setNextCursor] = useState(null);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionKey, setActionKey] = useState("");
  const [notice, setNotice] = useState({ type: "", text: "" });
  const [printNodeReadiness, setPrintNodeReadiness] = useState(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!authLoading && !isLoggedIn) {
      navigate("/login?redirect=/admin/orders", { replace: true });
    }
  }, [authLoading, isLoggedIn, navigate]);

  const fetchOrders = useCallback(async ({ append = false, cursor = null } = {}) => {
    if (!session?.access_token || !hasOrderManagerRole(session.user)) return;
    const requestId = ++requestIdRef.current;
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (statusFilter) params.set("status", statusFilter);
      if (searchQuery) params.set("q", searchQuery);
      if (cursor) params.set("cursor", cursor);

      const res = await fetch(`/.netlify/functions/admin-orders?${params}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Order service returned HTTP ${res.status}`);
      if (requestId !== requestIdRef.current) return;

      setOrders(previous => append
        ? [...new Map([...previous, ...(payload.orders || [])].map(order => [order.id, order])).values()]
        : (payload.orders || []));
      setNextCursor(payload.nextCursor || null);
      if (!append) setTotal(Number.isFinite(payload.total) ? payload.total : null);
      setLoadError("");
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      setLoadError(error.message || "Orders could not be loaded.");
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [searchQuery, session, statusFilter]);

  const fetchPrinterReadiness = useCallback(async ({ signal } = {}) => {
    if (!canManageOrders || !accessToken) return;
    try {
      const res = await fetch("/.netlify/functions/admin-print", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Printer status returned HTTP ${res.status}`);
      if (!payload?.packing
          || typeof payload.packing.configured !== "boolean"
          || (payload.packing.available !== null && typeof payload.packing.available !== "boolean")) {
        throw new Error("Printer status returned an invalid response.");
      }
      setPrintNodeReadiness({ packing: payload.packing, label: payload.label || null });
    } catch (error) {
      if (error?.name === "AbortError") return;
      setPrintNodeReadiness({
        packing: {
          configured: null,
          printerAvailable: null,
          computerAvailable: null,
          available: null,
          reason: "lookup_failed",
        },
        label: null,
      });
    }
  }, [accessToken, canManageOrders]);

  useEffect(() => {
    if (!canManageOrders || !session?.access_token) return undefined;
    const timer = window.setTimeout(fetchOrders, 0);
    return () => window.clearTimeout(timer);
  }, [canManageOrders, fetchOrders, session?.access_token]);

  useEffect(() => {
    if (!canManageOrders || !accessToken) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchPrinterReadiness({ signal: controller.signal });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accessToken, canManageOrders, fetchPrinterReadiness]);

  function applySearch(event) {
    event.preventDefault();
    setLoadError("");
    setNotice({ type: "", text: "" });
    setLoading(true);
    const nextSearch = searchInput.trim();
    if (nextSearch === searchQuery) fetchOrders();
    else setSearchQuery(nextSearch);
  }

  function changeStatusFilter(value) {
    if (value === statusFilter) return;
    setLoadError("");
    setNotice({ type: "", text: "" });
    setLoading(true);
    setStatusFilter(value);
  }

  function refreshOrders() {
    setLoadError("");
    setNotice({ type: "", text: "" });
    setLoading(true);
    fetchOrders();
    fetchPrinterReadiness();
  }

  async function performOrderAction(order, action, options = {}) {
    if (!session?.access_token || !action) return;
    const key = `${order.id}:${action}`;
    setActionKey(key);
    setNotice({ type: "", text: "" });

    try {
      const res = await fetch("/.netlify/functions/admin-orders", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          orderId: order.id,
          action,
          expectedPaymentStatus: order.payment_status,
          expectedFulfillmentStatus: order.fulfillment_status,
          fulfillmentMethod: options.fulfillmentMethod,
          expectedFulfillmentMethod: order.fulfillment_method,
          paymentReceivedVia: options.paymentReceivedVia,
          paymentAmountReceived: options.paymentAmountReceived,
          expectedPaymentAmount: options.expectedPaymentAmount,
          assignments: options.assignments,
          expectedLotAssignmentVersion: order.lot_assignment_version,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.order) {
        throw new Error(payload.error || `Order service returned HTTP ${res.status}`);
      }

      setOrders(previous => previous.map(item => item.id === order.id ? payload.order : item));
      const messages = {
        assign_lots: `${payload.order.order_number}: shipment lots saved.`,
        allocate_backorder: `${payload.order.order_number} now has stock allocated.`,
        confirm_payment: payload.order.backorder_pending ? `${payload.order.order_number} is paid and on backorder until stock is allocated.` : `${payload.order.order_number} is paid${isLocalHandoff(payload.order) ? " for local handoff" : ""}. ${isPrecountedOrder(payload.order) ? "Its inventory was already accounted before the August 10 cutoff, so stock was not changed." : "Inventory was deducted once."}`,
        cancel_unpaid: `${payload.order.order_number} was cancelled and its reserved stock was released.`,
        reopen_cancelled: payload.order.backorder_pending ? `${payload.order.order_number} was reopened on backorder with a fresh 24-hour payment window.` : isPrecountedOrder(payload.order)
          ? `${payload.order.order_number} was reopened with a fresh 24-hour payment window. This pre-counted order does not create a new inventory reservation.`
          : `${payload.order.order_number} was reopened. Its original products are reserved again for 24 hours; confirm payment before the new hold ends.`,
        mark_picked: `${payload.order.order_number} is marked picked.`,
        mark_packed: `${payload.order.order_number} is marked packed.`,
        mark_handed_off: `${payload.order.order_number} is marked handed off to the customer.`,
        update_fulfillment_method: `${payload.order.order_number} changed to ${isLocalHandoff(payload.order) ? "local handoff" : "shipping"}. Print an updated packing slip before continuing. Contact the customer if their delivery plans changed.`,
        update_payment_amount: `${payload.order.order_number}'s amount received was corrected. The original order total and inventory were not changed.`,
      };
      let text = messages[action] || `${payload.order.order_number} was updated.`;
      let type = "success";
      if (payload.packingSlip) {
        if (payload.packingSlip.deferred) {
          text += payload.packingSlip.reason === "lots"
            ? " Save the shipment lot assignment to queue the packing slip automatically."
            : " The packing slip will queue automatically after stock is allocated and any shipment lots are assigned.";
        } else if (payload.packingSlip?.printed) {
          text += payload.packingSlip.alreadyPrinted
            ? " The packing slip was already queued in PrintNode."
            : " The packing slip was automatically queued in PrintNode.";
          text += orderEmailNotice(payload.packingSlip.notification);
          type = payload.packingSlip.warning ? "error" : orderEmailNoticeType(payload.packingSlip.notification);
          if (payload.packingSlip.warning) text += ` ${payload.packingSlip.warning}`;
        } else {
          text += ` The order update is saved. ${payload.packingSlip?.error || "Printing could not be confirmed. Check the printer queue before using Print Packing Slip."}`;
          type = "error";
        }
      }
      if (payload.paymentEmail?.sent) text += " The payment detail email was sent to sales@tierone.bio.";
      if (payload.paymentEmail?.warning) { text += ` ${payload.paymentEmail.warning}`; type = "error"; }
      if (payload.warning) { text += ` ${payload.warning}`; type = "error"; }
      setNotice({ type, text });
      return true;
    } catch (error) {
      const errorText = formatOrderActionError(action, error.message);
      if (typeof options.onError === "function") options.onError(errorText);
      else setNotice({ type: "error", text: errorText });
      return false;
    } finally {
      setActionKey("");
    }
  }

  async function openFulfillmentPdf(order) {
    if (!canPrintFulfillment(order) || !session?.access_token || (isLocalHandoff(order) && !needsOrderCopy(order) && !canCompleteLocalHandoff(order))) return;
    const key = `${order.id}:pdf`;
    setActionKey(key);
    setNotice({ type: "", text: "" });
    const preview = window.open("", "_blank", "noopener,noreferrer");
    try {
      const res = await fetch(`/.netlify/functions/admin-fulfillment-pdf?orderId=${encodeURIComponent(order.id)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `Document service returned HTTP ${res.status}`);
      }
      const url = URL.createObjectURL(await res.blob());
      if (preview) preview.location.href = url;
      else window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      if (!needsOrderCopy(order)) await fetchOrders();
    } catch (error) {
      preview?.close();
      setNotice({ type: "error", text: error.message || "The packing slip could not be opened." });
    } finally {
      setActionKey("");
    }
  }

  async function printFulfillment(order) {
    if (!canPrintFulfillment(order)
        || !session?.access_token
        || printNodeReadiness?.packing?.available === false) return;
    const key = `${order.id}:print`;
    setActionKey(key);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch("/.netlify/functions/admin-print", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ orderId: order.id, document: "fulfillment" }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Print service returned HTTP ${res.status}`);
      await fetchOrders();
      setNotice({
        type: payload.warning ? "error" : orderEmailNoticeType(payload.notification),
        text: `${order.order_number}'s packing slip was queued in PrintNode.${orderEmailNotice(payload.notification)}${payload.warning ? ` ${payload.warning}` : ""}`,
      });
    } catch (error) {
      setNotice({ type: "error", text: error.message || "The packing slip could not be printed." });
    } finally {
      setActionKey("");
    }
  }

  async function openLocalHandoffLabel(order) {
    if (!isLocalHandoff(order) || order.payment_status !== "PAID" || !session?.access_token) return;
    const key = `${order.id}:pickup-label-pdf`;
    setActionKey(key);
    setNotice({ type: "", text: "" });
    const preview = window.open("", "_blank", "noopener,noreferrer");
    try {
      const res = await fetch(`/.netlify/functions/admin-local-handoff-label?orderId=${encodeURIComponent(order.id)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `Label service returned HTTP ${res.status}`);
      }
      const url = URL.createObjectURL(await res.blob());
      if (preview) preview.location.href = url;
      else window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      preview?.close();
      setNotice({ type: "error", text: error.message || "The pickup label could not be opened." });
    } finally {
      setActionKey("");
    }
  }

  async function printLocalHandoffLabel(order) {
    if (!isLocalHandoff(order) || order.payment_status !== "PAID" || !session?.access_token) return;
    const key = `${order.id}:pickup-label-print`;
    setActionKey(key);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch("/.netlify/functions/admin-print", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ orderId: order.id, document: "local_handoff_label" }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Print service returned HTTP ${res.status}`);
      setNotice({ type: "success", text: `${order.order_number}'s free 4×6 pickup label was sent to the label printer.` });
    } catch (error) {
      setNotice({ type: "error", text: error.message || "The pickup label could not be printed." });
    } finally {
      setActionKey("");
    }
  }

  function updateOrderShipment(orderId, shipment) {
    setOrders(previous => previous.map(order => order.id === orderId ? {
      ...order,
      shipment,
      status: shipment?.status === "LABEL_PURCHASED" ? "PROCESSING" : order.status,
      fulfillment_status: shipment?.status === "LABEL_PURCHASED" ? "LABEL_CREATED" : order.fulfillment_status,
    } : order));
  }

  if (authLoading || !isLoggedIn) return null;

  if (!canManageOrders) {
    return (
      <div style={{ maxWidth: 620, margin: "0 auto", padding: "150px 24px 90px", textAlign: "center" }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 12 }}>STAFF ACCESS</div>
        <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 28, color: "var(--text-primary)", marginBottom: 16 }}>ORDER MANAGEMENT</h1>
        <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, lineHeight: 1.6, color: "var(--text-secondary)", marginBottom: 24 }}>
          This account does not have order-management permission. If access was just granted, sign out and sign in again.
        </p>
        <button type="button" onClick={() => navigate("/account")} style={{ padding: "13px 28px", background: "transparent", border: "1px solid var(--red-primary)", color: "var(--red-primary)", fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 11, letterSpacing: "0.14em", textTransform: "uppercase", cursor: "pointer" }}>Back to Account</button>
      </div>
    );
  }

  return (
    <>
    <main className="order-console">
      <div className="oq-title">
        <h1>Orders</h1>
        {!loading && !loadError && <span className="oq-count">{total ?? orders.length}{total === null && nextCursor ? "+" : ""}</span>}
        <span className="oq-sort">Newest first</span>
        <button type="button" className="oq-refresh" onClick={refreshOrders} disabled={loading}>
          <OrderIcon name="refresh" />Refresh
        </button>
      </div>
      <form className="oq-toolbar" onSubmit={applySearch} role="search" aria-label="Orders">
        <div className="oq-search">
          <input type="search" aria-label="Search orders" placeholder="Search orders" aria-description="Search by order number, name, email or phone" title="Search by order number, name, email or phone"
            value={searchInput} onChange={event => setSearchInput(event.target.value)} />
          <button type="submit" aria-label="Search" title="Search"><OrderIcon name="search" size={20} /></button>
        </div>
        <div className="oq-quick" role="group" aria-label="Quick status filters">
          <button type="button" aria-pressed={!statusFilter} onClick={() => changeStatusFilter("")}>All</button>
          {ORDER_STATUS_OPTIONS.slice(0, 4).map(option => (
            <button type="button" key={option.value} aria-pressed={option.value === statusFilter}
              onClick={() => changeStatusFilter(option.value)}>{option.label}</button>
          ))}
        </div>
        <div className="oq-filter" data-filtered={!!statusFilter}>
          <span className="oq-filter-caption" aria-hidden="true">Status</span>
          <select aria-label="Filter by status" value={statusFilter} onChange={event => changeStatusFilter(event.target.value)}>
            <option value="">All statuses</option>
            {ORDER_STATUS_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <OrderIcon name="down" size={16} />
        </div>
      </form>
      {(searchQuery || statusFilter) && <div className="oq-query">
        <span>{statusFilter ? formatStatusLabel(statusFilter) : "All statuses"}{searchQuery && <> matching “{searchQuery}”</>}</span>
        <button type="button" onClick={() => {
          setLoading(true);
          setSearchInput("");
          setSearchQuery("");
          setStatusFilter("");
          setLoadError("");
          setNotice({ type: "", text: "" });
        }}>Clear filters</button>
      </div>}

      {notice.text && (
        <div role={notice.type === "success" ? "status" : "alert"} style={{ padding: "12px 15px", marginBottom: 16, border: `1px solid ${notice.type === "success" ? "rgba(34,197,94,0.45)" : "rgba(196,30,42,0.55)"}`, background: notice.type === "success" ? "rgba(34,197,94,0.08)" : "rgba(196,30,42,0.08)", color: notice.type === "success" ? "#22c55e" : "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, fontWeight: 600 }}>{notice.text}</div>
      )}
      {loadError && (
        <div role="alert" style={{ padding: "16px", marginBottom: 16, border: "1px solid rgba(196,30,42,0.55)", background: "rgba(196,30,42,0.08)", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}>
          {loadError} <button type="button" onClick={refreshOrders} style={{ marginLeft: 10, background: "none", border: 0, color: "#fff", textDecoration: "underline", cursor: "pointer" }}>Try again</button>
        </div>
      )}

      {loading ? (
        <div style={{ padding: 50, textAlign: "center", color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 16 }}>Loading the order queue…</div>
      ) : orders.length === 0 && !loadError ? (
        <div style={{ padding: 50, textAlign: "center", border: "1px solid var(--border)", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 17 }}>No orders match these filters.</div>
      ) : (
        <div className="oq-list">
          <div className="oq-columns" aria-hidden="true">
            <span>Customer</span><span>Order</span><span>Delivery</span><span>Status</span><span>Total</span><span>Next step</span>
          </div>
          {orders.map(order => <OrderQueueRow key={order.id} order={order} session={session} actionKey={actionKey}
            printNodeReadiness={printNodeReadiness} performOrderAction={performOrderAction}
            openFulfillmentPdf={openFulfillmentPdf} printFulfillment={printFulfillment}
            openLocalHandoffLabel={openLocalHandoffLabel} printLocalHandoffLabel={printLocalHandoffLabel}
            updateOrderShipment={updateOrderShipment} setNotice={setNotice} />)}
        </div>
      )}

      {nextCursor && !loading && (
        <div style={{ textAlign: "center", marginTop: 24 }}>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => { setLoadingMore(true); fetchOrders({ append: true, cursor: nextCursor }); }}
            style={{ padding: "13px 30px", background: "transparent", border: "1px solid var(--red-primary)", color: "var(--red-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", cursor: loadingMore ? "not-allowed" : "pointer", opacity: loadingMore ? 0.55 : 1 }}
          >{loadingMore ? "Loading…" : "Load 50 More"}</button>
        </div>
      )}
    </main>
    </>
  );
}

function OrderQueueRow({ order, session, actionKey, printNodeReadiness, performOrderAction, openFulfillmentPdf,
  printFulfillment, openLocalHandoffLabel, printLocalHandoffLabel, updateOrderShipment, setNotice }) {
  const [manualExpansion, setExpanded] = useState(null);
  const expanded = manualExpansion ?? (order.lot_selection_required === true && order.payment_status === "PAID");
  const [section, setSection] = useState("Details");
  const detailsId = "details-" + order.id;
  const toggleRef = useRef(null);
  const statusColors = orderStatusColors(order.status);
  const fulfillmentAction = nextFulfillmentAction(order);
  const busy = actionKey.startsWith(`${order.id}:`);
  const printReady = canPrintFulfillment(order);
  const localHandoffReady = canCompleteLocalHandoff(order);
  const pdfReady = printReady && (!isLocalHandoff(order) || needsOrderCopy(order) || localHandoffReady);
  const packingPrinterStatus = packingPrinterUiStatus(printNodeReadiness?.packing, pdfReady);
  const packingPrintReady = printReady && !packingPrinterStatus.unavailable;
  const localEmailMessage = isLocalHandoff(order)
    ? orderEmailStatusMessage(order.trackingEmail)
    : "";
  const localEmailNeedsReview = order.trackingEmail?.status === "NEEDS_REVIEW";
  const hold = formatReservationHold(order);
  const tracking = shipmentProgress(order);
  const needsLots = order.lot_selection_required && ["AWAITING_PAYMENT", "PAID"].includes(order.payment_status);
  const backorder = order.backorder_pending && order.payment_status !== "CANCELLED";
  const name = order.customer_name || "Guest customer";
  const current = order.currentProfile;
  const destination = [order.ship_address, order.ship_city, order.ship_state, order.ship_zip].filter(Boolean).join(", ");
  const savedAddress = current && [current.address, current.city, current.state, current.zip].filter(Boolean).join(", ");
  const differentAddress = savedAddress && savedAddress.toLowerCase() !== destination.toLowerCase();
  const differentName = current?.full_name && current.full_name !== order.customer_name;
  const differentPhone = current?.phone && current.phone !== order.customer_phone;
  const openForShipping = !isLocalHandoff(order) && ["ON_HOLD", "READY_TO_PICK", "PICKED", "PACKED"].includes(order.fulfillment_status);
  const view = next => {
    setSection(next);
    setExpanded(true);
    // Make the newly opened section visible even for the last card on screen.
    window.requestAnimationFrame(() => {
      const summary = toggleRef.current;
      if (summary && summary.getBoundingClientRect().bottom > window.innerHeight - 240) {
        summary.scrollIntoView?.({ block: "start" });
      }
    });
  };
  const close = () => {
    setExpanded(false);
    toggleRef.current?.focus({ preventScroll: true });
    toggleRef.current?.scrollIntoView?.({ block: "nearest" });
  };
  return <article className="oq-order" aria-label={order.order_number}>
    <div className="oq-row">
      <button type="button" className="oq-summary" ref={toggleRef} aria-describedby={detailsId + "-status"} aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => expanded ? close() : view(section)}>
        <span className="oq-customer">
          <strong>{name}</strong>
          <small>{order.customer_email || "No email"}</small>
        </span>
        <span className="oq-id">
          <span>{order.order_number}</span>
          <small>{order.created_at && formatAdminOrderDate(order.created_at)}</small>
        </span>
        <span className="oq-method">
          <OrderIcon name={isLocalHandoff(order) ? "pickup" : "ship"} size={16} />
          {isLocalHandoff(order) ? "Local handoff" : tracking?.summary || "Shipping"}
        </span>
        <strong className="oq-amount">${Number(order.total || 0).toFixed(2)}</strong>
        <span className="oq-chevron"><OrderIcon name="down" /></span>
      </button>
      <span className="oq-state" id={detailsId + "-status"} style={{ background: statusColors.background, color: statusColors.color }}>
        {formatStatusLabel(order.status)}
      </span>
      <div className="oq-next">
        {canConfirmPayment(order) && (
          <OrderPaymentConfirmation
            order={order}
            busy={busy}
            confirming={actionKey === `${order.id}:confirm_payment`}
            onConfirm={performOrderAction}
          />
        )}
        {canReopenCancelledOrder(order) && (
          <OrderReopenConfirmation
            order={order}
            busy={busy}
            reopening={actionKey === `${order.id}:reopen_cancelled`}
            onConfirm={performOrderAction}
          />
        )}
        {fulfillmentAction && (
          <button type="button" disabled={busy} onClick={() => performOrderAction(order, fulfillmentAction.action)} style={adminPrimaryButton(busy)}>
            {actionKey === `${order.id}:${fulfillmentAction.action}` ? "Saving…" : fulfillmentAction.label}
          </button>
        )}
        {!canConfirmPayment(order) && !canReopenCancelledOrder(order) && !fulfillmentAction && (
          <button type="button" aria-controls={detailsId} onClick={() => view(needsLots || backorder ? "Details" : "Fulfillment")}>
            {backorder ? "Review stock" : needsLots ? "Assign lots" : isLocalHandoff(order) ? "Handoff" :
              order.fulfillment_status === "PACKED" ? "Shipping label" : "Fulfillment"}
          </button>
        )}
      </div>
      {(hold || backorder || needsLots || (openForShipping && order.profile_synced_at)) && <div className="oq-flags">
        {openForShipping && order.profile_synced_at && <span>Customer details updated</span>}
        {hold && <span>{hold}</span>}
        {backorder && <span>On backorder · Est. {formatShipDate(order.estimated_ship_date)}</span>}
        {needsLots && <span>Lot assignment needed</span>}
      </div>}
    </div>

    {/* Keep editors mounted so switching sections preserves unfinished entries. */}
    <div className="oq-detail" id={detailsId} hidden={!expanded}>
      <div className="oq-sections" role="group" aria-label="Order sections">
        {["Details", "Payment", "Fulfillment"].map(label => (
          <button key={label} type="button" aria-pressed={section === label} onClick={() => setSection(label)}>{label}</button>
        ))}
      </div>
      <div className="oq-panel oq-overview" hidden={section !== "Details"}>
        <div>
          <AdminDetailHeading>Items</AdminDetailHeading>
          {Array.isArray(order.items) && order.items.length > 0 ? order.items.map((item, index) => (
            <div key={`${item.id || item.name}-${index}`} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "5px 0", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
              <span>{item.name} {item.dose} ×{item.qty}</span>
              <span style={{ color: "var(--text-primary)", whiteSpace: "nowrap" }}>${Number(item.lineTotal || 0).toFixed(2)}</span>
            </div>
          )) : <div style={{ whiteSpace: "pre-wrap", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{order.items_text || "No item detail"}</div>}
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
            {order.backorder_pending && (
              <div style={{ color: "#fbbf24", fontFamily: "'Rajdhani', sans-serif", marginBottom: 12 }}>
                <strong>On Backorder</strong> — estimated ship date: {formatShipDate(order.estimated_ship_date)}. The whole order is waiting for stock.
                {order.payment_status === "PAID" && <button disabled={busy} onClick={() => performOrderAction(order, "allocate_backorder")} style={{ display: "block", marginTop: 10, padding: "10px 16px", cursor: busy ? "wait" : "pointer" }}>Allocate stock</button>}
              </div>
            )}
            <AdminDetailHeading>{order.lot_selection_required ? "Current inventory allocation" : "Allocated lots"}</AdminDetailHeading>
            {order.lot_selection_required && !canAssignOrderLots(order) && <p role="status" style={{ color: "#fbbf24", fontSize: 15 }}>{order.backorder_pending ? "Allocate stock after payment to review the suggested lots." : order.payment_status === "AWAITING_PAYMENT" ? "Confirm payment to review the suggested lots." : "Review the shipment lots before picking or printing."}</p>}
            {(order.allocations || []).map((allocation, index) => (
              <div key={`${allocation.productId}-${allocation.lot?.id || index}`} style={{ padding: "4px 0", color: allocation.lot?.is_provisional ? "#fbbf24" : "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
                {allocation.productId} ×{allocation.quantity} — <strong>{formatLotLabel(allocation.lot)}</strong>
                {allocation.lot?.storage_location ? ` · ${allocation.lot.storage_location}` : ""}
              </div>
            ))}
            {(order.allocations || []).length === 0 && (
              <div style={{ color: "#fbbf24", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>No lot allocation is recorded yet.</div>
            )}
          </div>
          {canAssignOrderLots(order) && <OrderLotAssignmentEditor key={order.lot_assignment_version} order={order} busy={busy} onSave={performOrderAction} />}
        </div>
        <div>
          <AdminDetailHeading>Customer & delivery</AdminDetailHeading>
          <AdminDetailLine label="Name" value={name} />
          <AdminDetailLine label="Email" value={order.customer_email} />
          <AdminDetailLine label="Phone" value={order.customer_phone} />
          <AdminDetailLine label="Order address" value={destination} />
          {order.profile_synced_at && <AdminDetailLine label="Updated from account" value={formatAdminOrderDate(order.profile_synced_at)} />}
          {(differentAddress || differentName || differentPhone) && <div style={{ marginBlock: 12, paddingLeft: 12, borderLeft: "2px solid var(--border)" }}>
            <strong>Current account details</strong>
            {differentName && <AdminDetailLine label="Account name" value={current.full_name} />}
            {differentPhone && <AdminDetailLine label="Account phone" value={current.phone} />}
            {differentAddress && <AdminDetailLine label="Saved address" value={savedAddress} />}
            {differentAddress && !isLocalHandoff(order) && <small>The shipping destination for this order is shown above.</small>}
          </div>}
          <AdminDetailLine label="Fulfillment" value={isLocalHandoff(order) ? "Local handoff" : "Ship to customer"} />
          <OrderFulfillmentMethodEditor order={order} busy={busy} onSave={performOrderAction} />
          <AdminDetailLine label="Inventory accounting" value={isPrecountedOrder(order) ? "Already accounted — no deduction" : "Tracked automatically"} />
          {formatReservationHold(order) && <AdminDetailLine label="Inventory hold" value={formatReservationHold(order)} />}
        </div>
      </div>
      <div className="oq-panel oq-payment" hidden={section !== "Payment"}>
        <div>
          <AdminDetailHeading>Payment & totals</AdminDetailHeading>
          {order.dealer_sale && <DealerOrderBreakdown sale={order.dealer_sale} />}
          {(order.paymentEmails || []).map(email => (
            <AdminDetailLine key={email.id} label={`Staff email · $${Number(email.payment_amount_received).toFixed(2)}`}
              value={email.status === "SENT" ? "Sent to sales@tierone.bio" : email.status === "NEEDS_REVIEW" ? "Needs attention — check email configuration and function logs" : "Queued for automatic retry"} />
          ))}
          <AdminDetailLine label="Requested method" value={order.payment_method} />
          {order.payment_received_via && <AdminDetailLine label="Received via" value={order.payment_received_via} />}
          {order.payment_amount_received !== null && order.payment_amount_received !== undefined && (
            <>
              <AdminDetailLine label="Amount received" value={`$${Number(order.payment_amount_received).toFixed(2)}`} strong />
              <AdminDetailLine label="Payment difference" value={formatPaymentDifference(order)} />
            </>
          )}
          <AdminDetailLine label="Subtotal" value={`$${Number(order.subtotal || 0).toFixed(2)}`} />
          {Number(order.discount_amount || 0) > 0 && <AdminDetailLine label={`Discount${order.discount_code ? ` (${order.discount_code})` : ""}`} value={`−$${Number(order.discount_amount).toFixed(2)}`} />}
          <AdminDetailLine label="Shipping" value={Number(order.shipping || 0) === 0 ? "Free" : `$${Number(order.shipping).toFixed(2)}`} />
          <AdminDetailLine label="Total" value={`$${Number(order.total || 0).toFixed(2)}`} strong />
          {order.payment_status === "PAID" && (
            <div style={{ marginTop: 12 }}>
              <OrderPaymentAmountEditor
                order={order}
                busy={busy}
                correcting={actionKey === `${order.id}:update_payment_amount`}
                onSave={performOrderAction}
              />
            </div>
          )}
        </div>
        {canCancelUnpaidOrder(order) && (
          <button type="button" disabled={busy} onClick={() => {
            if (window.confirm(`Cancel ${order.order_number} and release its reserved inventory?`)) {
              performOrderAction(order, "cancel_unpaid");
            }
          }} style={adminDangerButton(busy)}>Cancel Unpaid</button>
        )}
      </div>
      <div className="oq-panel oq-fulfillment" hidden={section !== "Fulfillment"}>
        {order.payment_status === "PAID" && !isLocalHandoff(order) && (
          <OrderShippingControls
            key={order.profile_synced_at || "original"}
            order={order}
            session={session}
            onShipment={updateOrderShipment}
            setNotice={setNotice}
          />
        )}
        {order.payment_status === "PAID" && isLocalHandoff(order) && (
          <div style={{ margin: "0 18px 18px", padding: 14, border: "1px solid rgba(34,197,94,0.4)", background: "rgba(34,197,94,0.07)", color: "#22c55e", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}>
            <div>{needsOrderCopy(order) ? "Local handoff — this order-copy slip does not send a ready-for-pickup email or unlock handoff. After payment and stock allocation, print the updated fulfillment slip." : localHandoffReady ? "Local handoff — the PrintNode packing-slip job and customer email are recorded. You can now mark the order handed off." : "Local handoff — use Print Packing Slip below first. That PrintNode job queues the customer email and unlocks Mark Handed Off; Preview PDF is unavailable until then."} Carrier postage stays disabled. The free 4×6 label below is only for identifying pickup orders.</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              <button type="button" disabled={busy} onClick={() => openLocalHandoffLabel(order)} style={adminSecondaryButton(busy)}>
                {actionKey === `${order.id}:pickup-label-pdf` ? "Opening…" : "Open 4×6 Label"}
              </button>
              <button type="button" disabled={busy} onClick={() => printLocalHandoffLabel(order)} style={adminSecondaryButton(busy)}>
                {actionKey === `${order.id}:pickup-label-print` ? "Printing…" : "Print 4×6 Label"}
              </button>
            </div>
            {localEmailMessage && (
              <div role={localEmailNeedsReview ? "alert" : "status"} style={{ marginTop: 9, color: localEmailNeedsReview ? "#ff6b6b" : "var(--text-secondary)", fontSize: 14 }}>
                {localEmailMessage}
              </div>
            )}
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14, margin: "0 18px 18px", paddingTop: 16, borderTop: "1px solid var(--border)" }}>
          <div>
            <AdminDetailHeading>Fulfillment documents</AdminDetailHeading>
            <div style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
              {needsOrderCopy(order) ? (order.orderCopyPrintRecorded ? "Order-copy packing slip queued in PrintNode. You can print another copy below." : "Packing slips print automatically after payment and shipment lots are ready. You can print an unpaid order copy manually if needed.") : isPrecountedOrder(order) && (order.allocations || []).length === 0
                ? isLocalHandoff(order) && printReady
                  ? localHandoffReady
                    ? "Pre-counted cutoff order — the PrintNode packing-slip job is recorded. Preview PDF is now available for reference."
                    : "Pre-counted cutoff order — Print Packing Slip uses the original order items without a new lot allocation or stock deduction, then queues the customer email."
                  : "Pre-counted cutoff order — no new inventory allocation or deduction was created."
                : printReady
                  ? isLocalHandoff(order)
                    ? localHandoffReady ? "The PrintNode packing-slip job is recorded. Preview PDF is now available for reference." : "Use Print Packing Slip first; Preview PDF and Mark Handed Off unlock after PrintNode records the job and queues the email."
                    : "The branded packing slip is ready."
                  : order.lot_selection_required
                    ? "Assign shipment lots in Details before printing."
                  : orderHasProvisionalLots(order)
                    ? "Replace provisional lot IDs in Inventory before printing."
                    : "Confirm payment before printing."}
            </div>
            {printReady && (
              <div
                role={packingPrinterStatus.unavailable ? "alert" : "status"}
                style={{ color: packingPrinterStatus.color, fontFamily: "'Rajdhani', sans-serif", fontSize: 14, marginTop: 5 }}
              >
                {packingPrinterStatus.text}
              </div>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" disabled={busy || !pdfReady} onClick={() => openFulfillmentPdf(order)} style={adminSecondaryButton(busy || !pdfReady)}>
              {actionKey === `${order.id}:pdf` ? "Opening…" : isLocalHandoff(order) ? "Preview PDF" : "Open PDF"}
            </button>
            <button type="button" disabled={busy || !packingPrintReady} onClick={() => printFulfillment(order)} style={adminSecondaryButton(busy || !packingPrintReady)}>
              {actionKey === `${order.id}:print` ? "Printing…" : "Print Packing Slip"}
            </button>
          </div>
        </div>
      </div>
      <div className="oq-foot">
        <span>{formatWorkflowStatus(order)}</span>
        <button type="button" onClick={close}>Close order</button>
      </div>
    </div>
  </article>;
}

function OrderLotAssignmentEditor({ order, busy, onSave }) {
  // Mount only once choices arrive after payment or stock allocation. Keep
  // edits intact during unrelated renders, including order section changes.
  const products = order.lot_choices;
  const [editing, setEditing] = useState(false);
  const [quantities, setQuantities] = useState(() => initialLotQuantities(products, !!order.lots_confirmed_at));
  const [error, setError] = useState("");
  const required = order.lot_selection_required;
  async function save(event) {
    event.preventDefault();
    const result = validateLotQuantities(products, quantities);
    if (result.error) { setError(result.error); return; }
    setError("");
    const saved = await onSave(order, "assign_lots", { assignments: result.assignments, onError: setError });
    if (saved) setEditing(false);
  }
  return <div style={{ marginTop: 14, padding: 12, border: "1px solid var(--border)", fontFamily: "'Rajdhani', sans-serif" }}>
    <strong style={{ color: required ? "#fbbf24" : "var(--text-primary)" }}>{required ? "Assign shipment lots" : "Shipment lot assignment"}</strong>
    {required || editing ? <form onSubmit={save}>
      <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>{required ? "Quantities start with the oldest available lots. " : ""}Adjust any quantity before saving. Saving queues the packing slip and locks the lots when the slip is prepared.</p>
      {products.map(product => {
        const item = order.items.find(item => item.id === product.productId);
        return <fieldset key={product.productId} disabled={busy} style={{ border: "1px solid var(--border)", padding: 10, margin: "12px 0", minWidth: 0 }}>
          <legend style={{ color: "var(--text-primary)" }}>{item?.name || product.productId} {item?.dose} — {product.quantity} vials needed</legend>
          {product.lots.map(lot => <label key={lot.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "7px 0", color: "var(--text-secondary)" }}>
            <span><strong>{lot.lotNumber}</strong> · {lot.capacity} available{lot.assigned ? ` · ${lot.assigned} currently allocated` : ""}{lot.storageLocation ? ` · ${lot.storageLocation}` : ""}{lot.expiresOn ? ` · expires ${lot.expiresOn}` : ""}{lot.isProvisional ? " · real lot ID needed" : ""}</span>
            <input aria-label={`Vials from lot ${lot.lotNumber} for ${product.productId}`} type="number" min="0" max={lot.capacity} step="1" required disabled={lot.isProvisional} value={quantities[lot.id] ?? "0"} onChange={event => setQuantities(previous => ({ ...previous, [lot.id]: event.target.value }))} style={{ ...AUTH_INPUT_STYLE, width: 76, flexShrink: 0 }} />
          </label>)}
        </fieldset>;
      })}
      {error && <p role="alert" style={{ color: "#ff6b6b" }}>{error}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button type="submit" disabled={busy} style={adminPrimaryButton(busy)}>{busy ? "Saving…" : "Save Lot Assignment"}</button>
        <button type="button" disabled={busy} onClick={() => { setQuantities(initialLotQuantities(products)); setError(""); }} style={adminSecondaryButton(busy)}>Use oldest first</button>
        {!required && <button type="button" disabled={busy} onClick={() => setEditing(false)} style={adminSecondaryButton(busy)}>Cancel</button>}
      </div>
    </form> : <button type="button" disabled={busy} onClick={() => { setQuantities(initialLotQuantities(products, true)); setError(""); setEditing(true); }} style={{ ...adminSecondaryButton(busy), display: "block", marginTop: 10 }}>Change Lots</button>}
  </div>;
}

function OrderReopenConfirmation({ order, busy, reopening, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const triggerRef = useRef(null);
  const dialogRef = useRef(null);
  const titleId = `reopen-order-${order.id}`;
  const descriptionId = `reopen-order-description-${order.id}`;

  useEffect(() => {
    if (!open) return undefined;
    const trigger = triggerRef.current;
    const dialog = dialogRef.current;
    const focusableSelector = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const firstFocusable = dialog?.querySelector(focusableSelector);
    if (firstFocusable) firstFocusable.focus();
    else dialog?.focus();
    return () => trigger?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    const focusableSelector = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const focusableElements = () => Array.from(dialog?.querySelectorAll(focusableSelector) || []);
    function handleDialogKeyDown(event) {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = focusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleDialogKeyDown);
    return () => document.removeEventListener("keydown", handleDialogKeyDown);
  }, [busy, open]);

  function showDialog() {
    setError("");
    setOpen(true);
  }

  async function confirmReopen() {
    setError("");
    const reopened = await onConfirm(order, "reopen_cancelled", { onError: setError });
    if (reopened) setOpen(false);
  }

  return (
    <>
      <button ref={triggerRef} type="button" aria-haspopup="dialog" disabled={busy} onClick={showDialog} style={adminPrimaryButton(busy)}>
        {reopening ? "Reopening…" : "Uncancel Order"}
      </button>
      {open && (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-busy={busy} aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 20, background: "rgba(0,0,0,0.78)" }}>
          <div style={{ width: "min(540px, 100%)", padding: 24, border: "1px solid var(--border)", background: "#111", boxShadow: "0 24px 80px rgba(0,0,0,0.55)" }}>
            <div style={{ color: "var(--red-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 8 }}>Uncancel order</div>
            <h2 id={titleId} style={{ color: "var(--text-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 19, margin: "0 0 14px" }}>{order.order_number}</h2>
            <div id={descriptionId} style={{ color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 16, lineHeight: 1.55 }}>
              {order.backorder_pending ? (
                <p style={{ margin: 0 }}>This order will reopen on backorder with its original estimated ship date. Stock can be allocated after payment and replenishment.</p>
              ) : isPrecountedOrder(order) ? (
                <p style={{ margin: 0 }}>This older pre-counted order has no live inventory reservation to restore. Reopening it returns the order to Awaiting Payment for a fresh 24-hour window without changing inventory.</p>
              ) : (
                <p style={{ margin: 0 }}>Reopening will reserve the order&apos;s original products and quantities again. If an original lot no longer has enough available stock, nothing will change.</p>
              )}
              <p style={{ margin: "12px 0 0", color: "#fbbf24" }}>A fresh 24-hour payment window begins when this succeeds. The order will not be marked paid.</p>
            </div>
            {error && <div role="alert" style={{ marginTop: 16, padding: 11, border: "1px solid rgba(196,30,42,0.55)", background: "rgba(196,30,42,0.08)", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{error}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 9, marginTop: 20 }}>
              <button type="button" disabled={busy} onClick={() => setOpen(false)} style={adminSecondaryButton(busy)}>Keep Cancelled</button>
              <button type="button" disabled={busy} onClick={confirmReopen} style={adminPrimaryButton(busy)}>{reopening ? "Reopening…" : isPrecountedOrder(order) ? "Uncancel Order" : "Uncancel & Re-reserve"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function OrderFulfillmentMethodEditor({ order, busy, onSave }) {
  const [editing, setEditing] = useState(false);
  const [method, setMethod] = useState(order.fulfillment_method);
  const blocked = fulfillmentMethodChangeBlock(order);
  async function save() {
    const saved = await onSave(order, "update_fulfillment_method", { fulfillmentMethod: method });
    if (saved) setEditing(false);
  }
  return (
    <div style={{ margin: "12px 0", fontFamily: "'Rajdhani', sans-serif" }}>
      {!editing ? <button type="button" disabled={busy || !!blocked} style={adminSecondaryButton(busy || !!blocked)} onClick={() => { setMethod(order.fulfillment_method); setEditing(true); }}>Change Delivery Method</button> : (
        <fieldset disabled={busy || !!blocked} style={{ border: "1px solid var(--border)", padding: 12, margin: 0 }}>
          <legend>Delivery method</legend>
          <label style={{ display: "block", marginBottom: 8 }}><input type="radio" name={`delivery-method-${order.id}`} checked={method === "SHIP"} onChange={() => setMethod("SHIP")} /> Ship to customer</label>
          <label style={{ display: "block", marginBottom: 8 }}><input type="radio" name={`delivery-method-${order.id}`} checked={method === "LOCAL_HANDOFF"} onChange={() => setMethod("LOCAL_HANDOFF")} /> Local handoff</label>
          <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>Payment, shipping charges, and inventory stay the same. Print an updated packing slip after saving. If the customer already received an email, contact them about the change.</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" onClick={() => setEditing(false)} style={adminSecondaryButton(busy)}>Cancel</button>
            <button type="button" disabled={method === order.fulfillment_method} onClick={save} style={adminPrimaryButton(busy || method === order.fulfillment_method)}>{busy ? "Saving…" : "Save Delivery Method"}</button>
          </div>
        </fieldset>
      )}
      {blocked && <p style={{ color: "var(--text-dim)", fontSize: 13 }}>{blocked}</p>}
    </div>
  );
}

function OrderPaymentConfirmation({ order, busy, confirming, onConfirm }) {
  const defaultPaymentMethod = PAYMENT_RECEIVED_OPTIONS.includes(order?.payment_method)
    ? order.payment_method
    : "Other";
  const [open, setOpen] = useState(false);
  const [paymentReceivedVia, setPaymentReceivedVia] = useState(defaultPaymentMethod);
  const [fulfillmentMethod, setFulfillmentMethod] = useState(order.fulfillment_method || FULFILLMENT_METHODS.SHIP);
  const [paymentAmountReceived, setPaymentAmountReceived] = useState(Number(order.total || 0).toFixed(2));
  const paymentAmountValid = validPaymentAmountInput(paymentAmountReceived);

  function confirm() {
    if (!paymentAmountValid) return;
    onConfirm(order, "confirm_payment", { paymentReceivedVia, fulfillmentMethod, paymentAmountReceived });
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={() => { setFulfillmentMethod(order.fulfillment_method || FULFILLMENT_METHODS.SHIP); setOpen(true); }} style={adminPrimaryButton(busy)}>
        {confirming ? "Confirming…" : "Confirm Payment"}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby={`confirm-payment-${order.id}`} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 20, background: "rgba(0,0,0,0.78)" }}>
          <div style={{ width: "min(520px, 100%)", padding: 24, border: "1px solid var(--border)", background: "#111", boxShadow: "0 24px 80px rgba(0,0,0,0.55)" }}>
            <div style={{ color: "var(--red-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 8 }}>Payment confirmation</div>
            <h2 id={`confirm-payment-${order.id}`} style={{ color: "var(--text-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 19, margin: "0 0 18px" }}>{order.order_number}</h2>
            <div style={{ display: "grid", gap: 15 }}>
              {isPrecountedOrder(order) && (
                <div style={{ padding: 12, border: "1px solid rgba(96,165,250,0.45)", background: "rgba(96,165,250,0.08)", color: "#93c5fd", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
                  This order was placed on or before August 10, 2026. Its products were already counted as gone, so confirming payment will <strong>not change inventory</strong>.
                </div>
              )}
              <InventoryField label="Amount received">
                <input aria-label="Amount received" type="number" min="0" max="99999999.99" step="0.01" required value={paymentAmountReceived} onChange={event => setPaymentAmountReceived(event.target.value)} style={AUTH_INPUT_STYLE} />
                <div style={{ marginTop: 5, color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 12 }}>Original order total: ${Number(order.total || 0).toFixed(2)}</div>
              </InventoryField>
              <InventoryField label="Payment received via">
                <select value={paymentReceivedVia} onChange={event => setPaymentReceivedVia(event.target.value)} style={AUTH_INPUT_STYLE}>
                  {PAYMENT_RECEIVED_OPTIONS.map(method => <option key={method} value={method}>{method}</option>)}
                </select>
              </InventoryField>
              <fieldset style={{ margin: 0, padding: 14, border: "1px solid var(--border)" }}>
                <legend style={{ padding: "0 6px", color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 13 }}>How will the customer receive it?</legend>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, cursor: "pointer" }}>
                  <input type="radio" name={`fulfillment-${order.id}`} value={FULFILLMENT_METHODS.SHIP} checked={fulfillmentMethod === FULFILLMENT_METHODS.SHIP} onChange={event => setFulfillmentMethod(event.target.value)} />
                  <span><strong style={{ color: "var(--text-primary)" }}>Ship to customer</strong><br />Use the normal pick, pack, label, and printing workflow.</span>
                </label>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 9, marginTop: 12, color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, cursor: "pointer" }}>
                  <input type="radio" name={`fulfillment-${order.id}`} value={FULFILLMENT_METHODS.LOCAL_HANDOFF} checked={fulfillmentMethod === FULFILLMENT_METHODS.LOCAL_HANDOFF} onChange={event => setFulfillmentMethod(event.target.value)} />
                  <span><strong style={{ color: "var(--text-primary)" }}>Hand directly to customer</strong><br />Print a packing slip, send a customer confirmation email, and optionally print a free 4×6 pickup label. No carrier postage.</span>
                </label>
              </fieldset>
              {fulfillmentMethod === FULFILLMENT_METHODS.LOCAL_HANDOFF && (
                <div style={{ padding: 11, border: "1px solid rgba(34,197,94,0.4)", background: "rgba(34,197,94,0.07)", color: "#22c55e", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
                  After payment and stock allocation, use Print Packing Slip to queue the confirmation email, then use <strong>Mark Handed Off</strong> when the customer receives the order.
                </div>
              )}
            </div>
            <p style={{ color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{order.backorder_pending ? "This payment will be recorded while the order stays on backorder. After receiving stock, use Allocate stock. The packing slip queues automatically once stock and shipment lots are ready." : "Confirming payment queues the packing slip automatically. For multiple lots, printing waits until you save your shipment lot assignment after confirming payment. Printing problems do not undo payment; Print Packing Slip remains available for retries."}</p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 9, marginTop: 20 }}>
              <button type="button" disabled={busy} onClick={() => setOpen(false)} style={adminSecondaryButton(busy)}>Cancel</button>
              <button type="button" disabled={busy || !paymentAmountValid} onClick={confirm} style={adminPrimaryButton(busy || !paymentAmountValid)}>{confirming ? "Confirming…" : "Confirm Payment"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function OrderPaymentAmountEditor({ order, busy, correcting, onSave }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const amountValid = validPaymentAmountInput(amount);

  function openEditor() {
    setAmount(Number(order.payment_amount_received ?? order.total ?? 0).toFixed(2));
    setOpen(true);
  }

  async function save() {
    if (!amountValid) return;
    const saved = await onSave(order, "update_payment_amount", {
      paymentAmountReceived: amount,
      expectedPaymentAmount: order.payment_amount_received,
    });
    if (saved) setOpen(false);
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={openEditor} style={adminSecondaryButton(busy)}>
        {correcting ? "Saving…" : "Edit Amount Received"}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-labelledby={`edit-payment-amount-${order.id}`} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 20, background: "rgba(0,0,0,0.78)" }}>
          <div style={{ width: "min(500px, 100%)", padding: 24, border: "1px solid var(--border)", background: "#111", boxShadow: "0 24px 80px rgba(0,0,0,0.55)" }}>
            <div style={{ color: "var(--red-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 8 }}>Payment correction</div>
            <h2 id={`edit-payment-amount-${order.id}`} style={{ color: "var(--text-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 19, margin: "0 0 18px" }}>{order.order_number}</h2>
            <InventoryField label="Actual amount received">
              <input autoFocus aria-label="Actual amount received" type="number" min="0" max="99999999.99" step="0.01" required value={amount} onChange={event => setAmount(event.target.value)} style={AUTH_INPUT_STYLE} />
            </InventoryField>
            <div style={{ marginTop: 12, padding: 11, border: "1px solid var(--border)", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
              Original order total: <strong style={{ color: "var(--text-primary)" }}>${Number(order.total || 0).toFixed(2)}</strong>. Saving this correction will not change the order total, products, or inventory.
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 9, marginTop: 20 }}>
              <button type="button" disabled={busy} onClick={() => setOpen(false)} style={adminSecondaryButton(busy)}>Cancel</button>
              <button type="button" disabled={busy || !amountValid} onClick={save} style={adminPrimaryButton(busy || !amountValid)}>{correcting ? "Saving…" : "Save Amount"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function validPaymentAmountInput(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(text)) return false;
  const amount = Number(text);
  return Number.isFinite(amount) && amount >= 0 && amount < 100000000;
}

function formatPaymentDifference(order) {
  const difference = Number(order?.payment_amount_received || 0) - Number(order?.total || 0);
  if (Math.abs(difference) < 0.005) return "Matches order total";
  return difference < 0
    ? `$${Math.abs(difference).toFixed(2)} below order total`
    : `$${difference.toFixed(2)} above order total`;
}

function AdminInventoryPage() {
  const navigate = useNavigate();
  const { user, session, isLoggedIn, loading: authLoading } = useAuth();
  const canManageOrders = hasOrderManagerRole(user);
  useRouteMeta("/admin/inventory", { revealStaffTitle: !authLoading && canManageOrders });
  const [products, setProducts] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState({ type: "", text: "" });
  useEffect(() => {
    if (!authLoading && !isLoggedIn) navigate("/login?redirect=/admin/inventory", { replace: true });
  }, [authLoading, isLoggedIn, navigate]);

  const loadInventory = useCallback(async () => {
    if (!session?.access_token || !hasOrderManagerRole(session.user)) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/.netlify/functions/admin-inventory", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Inventory service returned HTTP ${res.status}`);
      setProducts(payload.products || []);
      setMovements(payload.movements || []);
    } catch (loadError) {
      setError(loadError.message || "Inventory could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!canManageOrders || !session?.access_token) return undefined;
    const timer = window.setTimeout(loadInventory, 0);
    return () => window.clearTimeout(timer);
  }, [canManageOrders, loadInventory, session?.access_token]);

  async function inventoryAction(body) {
    if (!session?.access_token) throw new Error("Your session has expired.");
    const res = await fetch("/.netlify/functions/admin-inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || `Inventory service returned HTTP ${res.status}`);
    await loadInventory();
    return payload;
  }

  const totals = inventoryDashboardTotals(products);
  const retailValue = inventoryRetailValue(products, PRODUCTS.map(product => ({
    id: product.id,
    price: applySale(product.price),
  })));
  if (authLoading || !isLoggedIn) return null;
  if (!canManageOrders) {
    return (
      <div style={{ maxWidth: 620, margin: "0 auto", padding: "150px 24px 90px", textAlign: "center" }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 12 }}>STAFF ACCESS</div>
        <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 28, color: "var(--text-primary)", marginBottom: 16 }}>INVENTORY MANAGEMENT</h1>
        <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, color: "var(--text-secondary)" }}>This account does not have inventory-management permission.</p>
      </div>
    );
  }

  return (
    <main style={{ maxWidth: 1280, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 16, marginBottom: 28 }}>
        <div>
          <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 10 }}>STAFF OPERATIONS</div>
          <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: "clamp(25px, 4vw, 38px)", color: "var(--text-primary)", margin: 0 }}>INVENTORY MANAGEMENT</h1>
          <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-dim)", margin: "8px 0 0" }}>Lot-level stock, reservations, and permanent movement history</p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(130px, 1fr))", gap: 10, marginBottom: 18 }} className="inventory-summary-grid">
        <InventorySummaryCard label="Products" value={totals.products} />
        <InventorySummaryCard label="On Hand" value={totals.onHand} />
        <InventorySummaryCard label="Reserved" value={totals.reserved} color="#f59e0b" />
        <InventorySummaryCard label="Available" value={totals.available} color="#22c55e" />
        <InventorySummaryCard label="Retail Value" value={retailValue.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} note="On hand × current single-vial price" color="#60a5fa" />
        <InventorySummaryCard label="Lot IDs Needed" value={totals.provisionalProducts} color={totals.provisionalProducts ? "#f59e0b" : "#22c55e"} />
      </div>

      {totals.provisionalProducts > 0 && (
        <div style={{ padding: "13px 15px", marginBottom: 16, border: "1px solid rgba(245,158,11,0.45)", background: "rgba(245,158,11,0.08)", color: "#fbbf24", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}>
          All products started at 50 units as requested. Replace each provisional lot with its real lot and batch ID before its first packing slip or shipping label can print.
        </div>
      )}
      {notice.text && <div role="status" style={{ padding: "12px 15px", marginBottom: 16, border: `1px solid ${notice.type === "success" ? "rgba(34,197,94,0.45)" : "rgba(196,30,42,0.55)"}`, background: notice.type === "success" ? "rgba(34,197,94,0.08)" : "rgba(196,30,42,0.08)", color: notice.type === "success" ? "#22c55e" : "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}>{notice.text}</div>}
      {error && <div role="alert" style={{ padding: 14, marginBottom: 16, border: "1px solid rgba(196,30,42,0.5)", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif" }}>{error}</div>}

      <InventoryReceiveForm products={products} onAction={inventoryAction} setNotice={setNotice} />

      {loading ? (
        <div style={{ padding: 50, textAlign: "center", color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif" }}>Loading inventory…</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 18 }}>
          {products.map(product => <InventoryProductCard key={product.product_id} product={product} onAction={inventoryAction} setNotice={setNotice} />)}
        </div>
      )}

      <details style={{ marginTop: 20, border: "1px solid var(--border)", background: "rgba(17,17,17,0.45)" }}>
        <summary style={{ padding: "14px 16px", cursor: "pointer", color: "var(--text-secondary)", fontFamily: "'Orbitron', sans-serif", fontSize: 10, fontWeight: 700, letterSpacing: "0.1em" }}>RECENT INVENTORY HISTORY</summary>
        <div style={{ padding: "0 16px 16px", overflowX: "auto" }}>
          {movements.slice(0, 50).map(movement => (
            <div key={movement.auditKey || movement.id} style={{ display: "grid", gridTemplateColumns: "150px minmax(150px, 1fr) 110px minmax(180px, 2fr)", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--border)", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 13, minWidth: 700 }}>
              <span>{formatAdminOrderDate(movement.created_at)}</span>
              <strong style={{ color: "var(--text-primary)" }}>{movement.product_id}</strong>
              <span>{movement.movement_type.replaceAll("_", " ")}</span>
              <span>{movement.on_hand_delta ? `On hand ${signedNumber(movement.on_hand_delta)}` : ""}{movement.reserved_delta ? ` · Reserved ${signedNumber(movement.reserved_delta)}` : ""}{movement.reason ? ` · ${movement.reason}` : ""}</span>
            </div>
          ))}
        </div>
      </details>
    </main>
  );
}

function InventorySummaryCard({ label, value, note = "", color = "var(--text-primary)" }) {
  return (
    <div style={{ padding: "14px 15px", border: "1px solid var(--border)", background: "rgba(17,17,17,0.55)" }}>
      <div style={{ color: "var(--text-dim)", fontFamily: "'Orbitron', sans-serif", fontSize: 8, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase" }}>{label}</div>
      <div style={{ color, fontFamily: "'Orbitron', sans-serif", fontSize: 23, fontWeight: 800, marginTop: 7 }}>{value}</div>
      {note && <div style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 11, lineHeight: 1.25, marginTop: 5 }}>{note}</div>}
    </div>
  );
}

function InventoryReceiveForm({ products, onAction, setNotice }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ productId: "", lotNumber: "", quantity: "" });
  const [automaticLot, setAutomaticLot] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await onAction({ action: "receive_lot", ...form, lotNumber: automaticLot ? "" : form.lotNumber, quantity: Number(form.quantity) });
      setNotice({ type: "success", text: `Lot ${result.lot.lot_number} received: ${result.lot.received_quantity} vials added.` });
      setAutomaticLot(true);
      setForm({ productId: "", lotNumber: "", quantity: "" });
      setOpen(false);
    } catch (submitError) {
      setError(submitError.message || "The lot could not be received.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.45)" }}>
      <button type="button" onClick={() => setOpen(value => !value)} style={{ width: "100%", padding: "14px 16px", textAlign: "left", background: "transparent", border: 0, color: "var(--text-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 10, fontWeight: 700, letterSpacing: "0.1em", cursor: "pointer" }}>{open ? "−" : "+"} RECEIVE A NEW LOT</button>
      {open && (
        <form onSubmit={submit} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(180px, 1fr))", gap: 12, padding: "0 16px 16px" }} className="inventory-form-grid">
          <InventoryField label="Product"><select required value={form.productId} onChange={event => setForm(previous => ({ ...previous, productId: event.target.value }))} style={AUTH_INPUT_STYLE}><option value="">Choose product</option>{products.map(product => <option key={product.product_id} value={product.product_id}>{product.product_name} {product.dose}</option>)}</select></InventoryField>
          <InventoryField label="Lot number">
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: "'Rajdhani', sans-serif", fontSize: 15, marginBottom: 8 }}><input type="checkbox" checked={automaticLot} onChange={event => setAutomaticLot(event.target.checked)} />Generate automatically</label>
            {automaticLot ? <div style={{ color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>An unused T1B-XXXX ID will be assigned when you receive this lot.</div> : <input aria-label="Lot number" required value={form.lotNumber} onChange={event => setForm(previous => ({ ...previous, lotNumber: event.target.value }))} style={AUTH_INPUT_STYLE} />}
          </InventoryField>
          <InventoryField label="Quantity received"><input required type="number" min="1" step="1" value={form.quantity} onChange={event => setForm(previous => ({ ...previous, quantity: event.target.value }))} style={AUTH_INPUT_STYLE} /></InventoryField>
          <div style={{ gridColumn: "1 / -1", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>Storage: Tier One BioSystems HQ · Expires two years after this batch is created.</div>
          {error && <div role="alert" style={{ gridColumn: "1 / -1", color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif" }}>{error}</div>}
          <button type="submit" disabled={busy} style={{ ...adminPrimaryButton(busy), justifySelf: "start" }}>{busy ? "Receiving…" : "Receive Lot"}</button>
        </form>
      )}
    </div>
  );
}

function InventoryProductCard({ product, onAction, setNotice }) {
  const totals = inventoryProductTotals(product);
  return (
    <article style={{ border: `1px solid ${totals.provisional ? "rgba(245,158,11,0.45)" : "var(--border)"}`, background: "rgba(17,17,17,0.55)" }}>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 1.5fr) repeat(3, minmax(90px, 0.55fr))", gap: 14, alignItems: "center", padding: "15px 17px" }} className="inventory-product-row">
        <div><strong style={{ color: "var(--text-primary)", fontFamily: "'Orbitron', sans-serif", fontSize: 13 }}>{product.product_name} {product.dose}</strong><div style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 13, marginTop: 4 }}>{product.product_id}{totals.provisional ? " · real lot ID needed" : ""}</div></div>
        <InventoryMiniStat label="On hand" value={totals.onHand} />
        <InventoryMiniStat label="Reserved" value={totals.reserved} color="#f59e0b" />
        <InventoryMiniStat label="Available" value={totals.available} color={totals.available <= Number(product.reorder_point || 0) ? "#ff6b6b" : "#22c55e"} />
      </div>
      <details style={{ borderTop: "1px solid var(--border)" }} open={totals.provisional || undefined}>
        <summary style={{ padding: "10px 17px", cursor: "pointer", color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>Manage {product.lots.length} lot{product.lots.length === 1 ? "" : "s"}</summary>
        <div style={{ padding: "0 17px 17px", display: "flex", flexDirection: "column", gap: 9 }}>
          {product.lots.map(lot => (
            <InventoryLotEditor
              key={`${lot.id}:${lot.updated_at || ""}:${product.reorder_point}`}
              lot={lot}
              product={product}
              onAction={onAction}
              setNotice={setNotice}
            />
          ))}
        </div>
      </details>
    </article>
  );
}

function InventoryMiniStat({ label, value, color = "var(--text-primary)" }) {
  return <div><div style={{ color: "var(--text-dim)", fontFamily: "'Orbitron', sans-serif", fontSize: 8, letterSpacing: "0.08em" }}>{label.toUpperCase()}</div><div style={{ color, fontFamily: "'Orbitron', sans-serif", fontSize: 17, fontWeight: 800, marginTop: 4 }}>{value}</div></div>;
}

function InventoryLotEditor({ lot, product, onAction, setNotice }) {
  const [editing, setEditing] = useState(lot.is_provisional);
  const [form, setForm] = useState({ lotNumber: lot.is_provisional ? "" : lot.lot_number, supplierBatchId: lot.supplier_batch_id || "", expiresOn: lot.expires_on || "", storageLocation: lot.storage_location || "", reorderPoint: String(product.reorder_point ?? 10) });
  const [adjustment, setAdjustment] = useState({ delta: "", reason: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function saveMetadata(event) {
    event.preventDefault();
    setBusy("save"); setError("");
    try {
      await onAction({ action: "update_lot", lotId: lot.id, expectedUpdatedAt: lot.updated_at, ...form, reorderPoint: Number(form.reorderPoint) });
      setNotice({ type: "success", text: `${product.product_name} ${product.dose} now uses lot ${form.lotNumber}.` });
      setEditing(false);
    } catch (saveError) { setError(saveError.message || "The lot could not be updated."); }
    finally { setBusy(""); }
  }

  async function applyAdjustment(event) {
    event.preventDefault();
    setBusy("adjust"); setError("");
    try {
      await onAction({ action: "adjust_lot", lotId: lot.id, delta: Number(adjustment.delta), reason: adjustment.reason });
      setNotice({ type: "success", text: `Inventory was adjusted by ${signedNumber(Number(adjustment.delta))}; the reason is in the audit history.` });
      setAdjustment({ delta: "", reason: "" });
    } catch (adjustError) { setError(adjustError.message || "Inventory could not be adjusted."); }
    finally { setBusy(""); }
  }

  return (
    <div style={{ padding: 12, border: `1px solid ${lot.is_provisional ? "rgba(245,158,11,0.4)" : "var(--border)"}`, background: "rgba(0,0,0,0.18)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ color: lot.is_provisional ? "#fbbf24" : "var(--text-primary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 15 }}><strong>{formatLotLabel(lot)}</strong> · {lot.on_hand} on hand · {lot.reserved} reserved · {Math.max(0, lot.on_hand - lot.reserved)} available</div>
        <button type="button" onClick={() => setEditing(value => !value)} style={adminSecondaryButton(false)}>{editing ? "Close" : "Edit Lot"}</button>
      </div>
      {editing && (
        <form onSubmit={saveMetadata} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(140px, 1fr))", gap: 9, marginTop: 12 }} className="inventory-lot-grid">
          <InventoryField label="Real lot number"><input required value={form.lotNumber} onChange={event => setForm(previous => ({ ...previous, lotNumber: event.target.value }))} style={AUTH_INPUT_STYLE} /></InventoryField>
          <InventoryField label="Expiration"><input type="date" value={form.expiresOn} onChange={event => setForm(previous => ({ ...previous, expiresOn: event.target.value }))} style={AUTH_INPUT_STYLE} /></InventoryField>
          <InventoryField label="Low-stock alert"><input type="number" min="0" step="1" value={form.reorderPoint} onChange={event => setForm(previous => ({ ...previous, reorderPoint: event.target.value }))} style={AUTH_INPUT_STYLE} /></InventoryField>
          <button type="submit" disabled={Boolean(busy)} style={{ ...adminPrimaryButton(Boolean(busy)), justifySelf: "start" }}>{busy === "save" ? "Saving…" : "Save Lot"}</button>
        </form>
      )}
      {!lot.is_provisional && (
        <form onSubmit={applyAdjustment} style={{ display: "grid", gridTemplateColumns: "130px minmax(220px, 1fr) auto", gap: 9, alignItems: "end", marginTop: 12 }} className="inventory-adjust-grid">
          <InventoryField label="Adjustment (+/-)"><input type="number" required step="1" value={adjustment.delta} onChange={event => setAdjustment(previous => ({ ...previous, delta: event.target.value }))} style={AUTH_INPUT_STYLE} /></InventoryField>
          <InventoryField label="Required reason"><input required minLength="3" value={adjustment.reason} onChange={event => setAdjustment(previous => ({ ...previous, reason: event.target.value }))} style={AUTH_INPUT_STYLE} placeholder="Count correction, damaged vial, return…" /></InventoryField>
          <button type="submit" disabled={Boolean(busy)} style={adminSecondaryButton(Boolean(busy))}>{busy === "adjust" ? "Applying…" : "Apply Adjustment"}</button>
        </form>
      )}
      {error && <div role="alert" style={{ marginTop: 9, color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{error}</div>}
    </div>
  );
}

function InventoryField({ label, children }) {
  return <label style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 12 }}>{label}<div style={{ marginTop: 4 }}>{children}</div></label>;
}

function signedNumber(value) {
  const number = Number(value || 0);
  return number > 0 ? `+${number}` : String(number);
}

function OrderIcon({ name, size = 18 }) {
  const paths = {
    finance: "M3 3v18h18 M7 16v-4 M12 16V8 M17 16V4",
    orders: "M5 5h14v16H5z M9 3h6v4H9z M9 12h6m-6 4h4",
    inventory: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10 M7.5 4.5l9 5",
    dealers: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v2",
    account: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
    refresh: "M20 11a8 8 0 1 0-2 6 M20 4v7h-7",
    down: "M6 9l6 6 6-6",
    ship: "M4 17H2V5h12v12H8m6-9h4l4 5v4h-2m-6 0h2 M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M20 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    pickup: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function AdminFinancePage() {
  const { user, session, loading, isLoggedIn } = useAuth();
  const allowed = isLoggedIn && user.app_metadata?.role === "admin";
  useRouteMeta("/admin/finance", { revealStaffTitle: !loading && allowed });
  if (loading) return null;
  if (!isLoggedIn) return <Navigate to="/login?redirect=/admin/finance" replace />;
  if (!allowed) return <main className="order-console">Administrator access required.</main>;
  return <FinanceDashboard key={user.id} token={session.access_token} />;
}

function AdminOperationsNav() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const links = ["Orders", "Inventory", "Dealers"];
  if (user?.app_metadata?.role === "admin") links.push("Finance");
  return <nav className="ops-nav" aria-label="Staff operations">
    {links.map(label => {
      const id = label.toLowerCase();
      const path = "/admin/" + id;
      return <Link key={id} to={path} aria-current={pathname.replace(/\/$/, "") === path ? "page" : undefined}>
        <OrderIcon name={id} />{label}
      </Link>;
    })}
  </nav>;
}

function orderEmailNotice(notification) {
  const messages = {
    SENT: " The customer confirmation email was sent.",
    QUEUED: " The customer confirmation email is queued for automatic delivery.",
    PENDING: " The customer confirmation email is queued for automatic delivery.",
    SENDING: " The customer confirmation email is being sent.",
    ERROR: " The customer confirmation email is queued for an automatic retry.",
    RETRYING: " The customer confirmation email is queued for an automatic retry.",
    NEEDS_REVIEW: " The customer confirmation email needs staff attention.",
    TEST_LABEL: " This is a Shippo test label, so no customer email was sent.",
    WAITING_FOR_PACKING_SLIP: " The customer email will send after the packing slip is printed.",
    WAITING_FOR_LABEL: " The customer email will send after a shipping label is printed.",
  };
  return messages[notification?.state] || "";
}

function orderEmailNoticeType(notification) {
  return notification?.state === "NEEDS_REVIEW" ? "error" : "success";
}

function orderEmailStatusMessage(notification) {
  const status = String(notification?.status || "").toUpperCase();
  const emailName = notification?.fulfillment_method === FULFILLMENT_METHODS.LOCAL_HANDOFF
    ? "Customer hand-delivery confirmation email"
    : "Customer tracking email";
  if (status === "SENT") {
    const sentAt = notification?.sent_at ? " " + formatAdminOrderDate(notification.sent_at) : "";
    return emailName + " sent" + sentAt + ".";
  }
  if (status === "NEEDS_REVIEW") {
    return emailName + " needs staff attention. " + (notification?.last_error || "Check the Netlify function logs before taking further action.");
  }
  if (status === "ERROR") {
    const retryAt = notification?.next_attempt_at ? " after " + formatAdminOrderDate(notification.next_attempt_at) : "";
    return emailName + " is queued for an automatic retry" + retryAt + ".";
  }
  if (status === "SENDING") return emailName + " is being sent.";
  if (status === "PENDING") return emailName + " is queued for automatic delivery.";
  return "";
}

function shipmentProgress(order) {
  const shipment = order.shipment;
  if (isLocalHandoff(order) || !shipment?.carrier_status) return null;
  const delivered = shipment.carrier_status === "DELIVERED";
  const label = {
    PRE_TRANSIT: "Awaiting carrier scan",
    TRANSIT: "In transit",
    FAILURE: "Delivery issue",
    RETURNED: "Returning to sender",
    DELIVERED: "Delivered",
    UNKNOWN: "Awaiting tracking",
  }[shipment.carrier_status];
  const eventAt = shipment.carrier_event_at;
  const date = delivered && eventAt
    ? new Date(eventAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "";
  return {
    label, summary: delivered ? date || shipment.carrier : label,
    eventAt, checkedAt: shipment.tracking_checked_at,
    problem: ["FAILURE", "RETURNED"].includes(shipment.carrier_status),
  };
}

function OrderShippingControls({ order, session, onShipment, setNotice }) {
  const [parcel, setParcel] = useState({ ...DEFAULT_PARCEL });
  const [rates, setRates] = useState([]);
  const [selectedRateId, setSelectedRateId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const shipment = order.shipment || null;
  const progress = shipmentProgress(order);
  const labelUrl = shipment?.label_url || shipment?.labelUrl || "";
  const trackingNumber = shipment?.tracking_number || shipment?.trackingNumber || "";
  const trackingUrl = shipment?.tracking_url || shipment?.trackingUrl || "";
  const trackingEmail = order.trackingEmail || null;
  const trackingEmailMessage = orderEmailStatusMessage(trackingEmail);
  const trackingEmailNeedsReview = trackingEmail?.status === "NEEDS_REVIEW";
  const provisional = orderHasProvisionalLots(order);
  const readyForLabel = order.fulfillment_status === "PACKED";

  async function shippingRequest(action, extra = {}) {
    const res = await fetch("/.netlify/functions/admin-shipping", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action, orderId: order.id, profileSyncedAt: order.profile_synced_at ?? null, ...extra }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || `Shipping service returned HTTP ${res.status}`);
    return payload;
  }

  async function getRates() {
    if (!session?.access_token || provisional) return;
    setBusy("rates");
    setError("");
    try {
      const payload = await shippingRequest("get_rates", { parcel });
      setRates(payload.rates || []);
      setSelectedRateId(payload.rates?.[0]?.id || "");
    } catch (requestError) {
      setError(requestError.message || "Rates could not be loaded.");
    } finally {
      setBusy("");
    }
  }

  async function buyLabel() {
    const rate = rates.find(candidate => candidate.id === selectedRateId);
    if (!rate || !session?.access_token) return;
    if (!window.confirm(`Buy the ${rate.provider} ${rate.serviceName} label for $${rate.amount.toFixed(2)}? This charges your Shippo account.`)) return;
    setBusy("buy");
    setError("");
    try {
      const payload = await shippingRequest("buy_label", { rateId: rate.id, autoPrint: true });
      onShipment(order.id, payload.shipment);
      const printText = payload.print?.printed
        ? " The 4×6 label was sent to PrintNode."
        : payload.print?.error ? ` ${payload.print.error}` : "";
      setNotice({
        type: orderEmailNoticeType(payload.notification),
        text: `Shipping label purchased for ${order.order_number}.${printText}${orderEmailNotice(payload.notification)}`,
      });
    } catch (requestError) {
      setError(requestError.message || "The label could not be purchased.");
    } finally {
      setBusy("");
    }
  }

  async function printLabel() {
    setBusy("print");
    setError("");
    try {
      const res = await fetch("/.netlify/functions/admin-print", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ orderId: order.id, document: "label" }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `Print service returned HTTP ${res.status}`);
      setNotice({
        type: orderEmailNoticeType(payload.notification),
        text: `${order.order_number}'s shipping label was sent to PrintNode.${orderEmailNotice(payload.notification)}`,
      });
    } catch (printError) {
      setError(printError.message || "The label could not be printed.");
    } finally {
      setBusy("");
    }
  }

  function parcelField(field, label, step = "0.1") {
    return (
      <label style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 12 }}>
        {label}
        <input type="number" min="0.1" max={field === "weight" ? "16" : "100"} step={step} value={parcel[field]} onChange={event => setParcel(previous => ({ ...previous, [field]: event.target.value }))} style={{ ...AUTH_INPUT_STYLE, marginTop: 4, padding: "8px 9px", fontSize: 13 }} />
      </label>
    );
  }

  return (
    <div className="oq-shipping">
      <AdminDetailHeading>Shipping label</AdminDetailHeading>
      <AdminDetailLine label="Ship to" value={[order.customer_name, order.ship_address, order.ship_city, order.ship_state, order.ship_zip].filter(Boolean).join(", ")} />
      {order.profile_synced_at && !labelUrl && <p style={{ color: "#fbbf24" }}>
        Customer details updated {formatAdminOrderDate(order.profile_synced_at)}. Check the address and replace any outdated packing slip.
      </p>}
      {progress && <div style={{ marginBottom: 12, color: "var(--text-secondary)" }}>
        <strong style={{ color: progress.problem ? "#fbbf24" : "var(--text-primary)" }}>
          {shipment.carrier && shipment.carrier + " · "}{progress.label}
          {progress.eventAt && <> · <time dateTime={progress.eventAt}>{formatAdminOrderDate(progress.eventAt)}</time></>}
        </strong>
        {progress.checkedAt && <div style={{ fontSize: 13 }}>Last checked {formatAdminOrderDate(progress.checkedAt)}</div>}
      </div>}
      {trackingEmailMessage && (
        <div
          role={trackingEmailNeedsReview ? "alert" : "status"}
          style={{
            marginBottom: 12,
            padding: "10px 12px",
            border: `1px solid ${trackingEmailNeedsReview ? "rgba(255,107,107,0.55)" : "rgba(34,197,94,0.35)"}`,
            background: trackingEmailNeedsReview ? "rgba(196,30,42,0.08)" : "rgba(34,197,94,0.06)",
            color: trackingEmailNeedsReview ? "#ff6b6b" : "var(--text-secondary)",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 14,
          }}
        >
          {trackingEmailMessage}
        </div>
      )}
      {provisional ? (
        <div style={{ color: "#fbbf24", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>Enter the real lot numbers before sending order data to Shippo.</div>
      ) : labelUrl ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ color: "var(--text-secondary)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>
            {trackingNumber ? <>Tracking: <strong style={{ color: "var(--text-primary)" }}>{trackingNumber}</strong></> : "Label purchased"}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <a href={labelUrl} target="_blank" rel="noopener noreferrer" style={{ ...adminSecondaryButton(false), display: "inline-block", textDecoration: "none" }}>Open Label</a>
            {trackingUrl && <a href={trackingUrl} target="_blank" rel="noopener noreferrer" style={{ ...adminSecondaryButton(false), display: "inline-block", textDecoration: "none" }}>Track</a>}
            <button type="button" disabled={Boolean(busy)} onClick={printLabel} style={adminSecondaryButton(Boolean(busy))}>{busy === "print" ? "Printing…" : "Print Label"}</button>
          </div>
        </div>
      ) : !readyForLabel ? (
        <div style={{ color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>Mark the order picked and packed before requesting postage.</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(80px, 1fr)) auto", gap: 8, alignItems: "end" }} className="admin-shipping-fields">
            {parcelField("length", "Length (in)")}
            {parcelField("width", "Width (in)")}
            {parcelField("height", "Thickness (in)")}
            {parcelField("weight", "Weight (oz)")}
            <button type="button" disabled={Boolean(busy)} onClick={getRates} style={adminSecondaryButton(Boolean(busy))}>{busy === "rates" ? "Loading…" : "Get Rates"}</button>
          </div>
          {rates.length > 0 && (
            <div style={{ display: "flex", gap: 10, alignItems: "end", marginTop: 12, flexWrap: "wrap" }}>
              <label style={{ flex: "1 1 300px", color: "var(--text-dim)", fontFamily: "'Rajdhani', sans-serif", fontSize: 12 }}>
                Carrier and service
                <select value={selectedRateId} onChange={event => setSelectedRateId(event.target.value)} style={{ ...AUTH_INPUT_STYLE, marginTop: 4, padding: "9px 10px" }}>
                  {rates.map(rate => <option key={rate.id} value={rate.id}>{rate.provider} — {rate.serviceName} — ${rate.amount.toFixed(2)}{rate.estimatedDays ? ` — ${rate.estimatedDays} days` : ""}</option>)}
                </select>
              </label>
              <button type="button" disabled={Boolean(busy) || !selectedRateId} onClick={buyLabel} style={adminPrimaryButton(Boolean(busy) || !selectedRateId)}>{busy === "buy" ? "Buying…" : "Buy & Print Label"}</button>
            </div>
          )}
        </>
      )}
      {error && <div role="alert" style={{ marginTop: 10, color: "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 14 }}>{error}</div>}
    </div>
  );
}

function adminPrimaryButton(disabled) {
  return { padding: "10px 13px", background: disabled ? "rgba(196,30,42,0.3)" : "var(--red-primary)", border: "1px solid var(--red-primary)", color: "#fff", fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.6 : 1 };
}

function adminSecondaryButton(disabled) {
  return { padding: "9px 12px", background: "transparent", border: "1px solid var(--border)", color: disabled ? "var(--text-dim)" : "var(--text-secondary)", fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.55 : 1 };
}

function adminDangerButton(disabled) {
  return { ...adminSecondaryButton(disabled), border: "1px solid rgba(255,107,107,0.6)", color: disabled ? "var(--text-dim)" : "#ff6b6b" };
}

function formatWorkflowStatus(order) {
  const payment = String(order?.payment_status || "UNKNOWN").replaceAll("_", " ").toLowerCase();
  const fulfillment = String(order?.fulfillment_status || "UNKNOWN").replaceAll("_", " ").toLowerCase();
  return `${payment} · ${isLocalHandoff(order) ? "local handoff · " : ""}${fulfillment}`;
}

function formatOrderActionError(action, message) {
  if (action !== "reopen_cancelled") return message || "The order could not be updated.";
  const normalized = String(message || "").toLowerCase();
  if (normalized.includes("insufficient_inventory") || normalized.includes("originally allocated lots") || normalized.includes("not enough available inventory") || normalized.includes("not enough stock")) {
    return "This order cannot be reopened because one or more originally allocated lots no longer have enough stock. Make those exact lots available again in Inventory, then try again.";
  }
  if (normalized.includes("inventory_reservation_mismatch") || normalized.includes("precounted_order_has_reservations") || normalized.includes("inventory records need review") || normalized.includes("inventory needs review")) {
    return "This order's reservation history needs review before it can be reopened. Check its allocated lots and current inventory, then try again.";
  }
  if (normalized.includes("order_reopen_status_conflict") || normalized.includes("order_reopen_state_mismatch") || normalized.includes("someone else updated") || normalized.includes("fully cancelled state")) {
    return "This order changed before it could be reopened. Refresh the order list and make sure it is still cancelled, then try again.";
  }
  return "The order could not be reopened. Refresh the order list and try again; if it still fails, review its allocated lots in Inventory.";
}

function AdminDetailHeading({ children }) {
  return <h3 className="oq-heading">{children}</h3>;
}

function AdminDetailLine({ label, value, strong = false }) {
  return (
    <div className="oq-line">
      <span style={{ color: "var(--text-dim)" }}>{label}</span>
      <span style={{ color: strong ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: strong ? 700 : 500, textAlign: "right" }}>{value || "—"}</span>
    </div>
  );
}

function formatAdminOrderDate(iso) {
  try {
    return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatReservationHold(order) {
  if (!order?.reservation_expires_at) return "";
  const deadline = formatAdminOrderDate(order.reservation_expires_at);
  if (!deadline) return "";
  if (order.payment_status === "AWAITING_PAYMENT") return `${order.backorder_pending ? "Payment due by" : "Reserved until"} ${deadline}`;
  if (order.payment_status === "CANCELLED") return `Original hold deadline: ${deadline}`;
  return "";
}

function formatStatusLabel(status) {
  return ORDER_STATUS_OPTIONS.find(option => option.value === status)?.label || status || "Unknown";
}

function orderStatusColors(status) {
  if (status === "AWAITING PAYMENT") return { color: "#f59e0b", border: "rgba(245,158,11,0.45)", background: "rgba(245,158,11,0.08)" };
  if (status === "CANCELLED" || status === "REFUNDED") return { color: "#ff6b6b", border: "rgba(196,30,42,0.5)", background: "rgba(196,30,42,0.08)" };
  if (status === "SHIPPED" || status === "PROCESSING") return { color: "#60a5fa", border: "rgba(96,165,250,0.45)", background: "rgba(96,165,250,0.08)" };
  return { color: "#22c55e", border: "rgba(34,197,94,0.4)", background: "rgba(34,197,94,0.08)" };
}

// ─── Account Page (Profile + Order History) ───────────────────────────────────

const DEALER_BUTTON_STYLE = { padding: '12px 18px', background: 'var(--red-primary)', border: '1px solid var(--red-primary)', color: '#fff', fontFamily: "'Rajdhani', sans-serif", fontSize: 16, fontWeight: 700, cursor: 'pointer' };
const DEALER_PANEL_STYLE = { padding: 24, border: '1px solid var(--border)', background: 'var(--bg-card)', marginBottom: 24 };
const DEALER_DELIVERY_LABELS = { LOCAL_HANDOFF: 'Dealer picks up and hand-delivers', SHIP_TO_DEALER: 'Tier One ships to dealer', SHIP_TO_CUSTOMER: 'Tier One ships to customer' };

async function dealerApi(token, params = '', body) {
  const response = await fetch(`/.netlify/functions/dealers${params}`, {
    method: body ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Dealer service is unavailable.');
  return data;
}

function DealerOrderBreakdown({ sale }) {
  return <div style={{ padding: 16, border: '1px solid var(--red-primary)', marginBottom: 16 }}>
    <strong>Dealer order · {sale.dealerName}</strong>
    <p style={{ margin: '6px 0' }}>Customer reference: {sale.customerReference}</p>
    {!!sale.discountCodes?.length && <>
      <p style={{ margin: '6px 0' }}>Codes: <strong>{sale.discountCodes.join(', ')}</strong></p>
      {!!sale.discount && <p style={{ margin: '6px 0' }}>Customer product total: {money(sale.retailSubtotal)} − {money(sale.customerDiscountAmount)} = <strong>{money(sale.customerSubtotalAfterDiscount)}</strong></p>}
    </>}
    <p style={{ margin: '6px 0' }}>Collect from customer: <strong>{money(sale.customerTotal)}</strong></p>
    <p style={{ margin: '6px 0' }}>Pay Tier One: <strong>{money(sale.dealerTotal)}</strong></p>
    <p style={{ margin: '6px 0', color: '#69b34c' }}>Dealer keeps: <strong>{money(sale.retained)}</strong></p>
    <small>{sale.percentOff}% retained from the {sale.discount ? 'discounted ' : ''}product total · Shipping passes through · Original delivery: {DEALER_DELIVERY_LABELS[sale.delivery]} · Before dealer expenses</small>
  </div>;
}

function DealerStats({ summary }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: 12, marginBottom: 24 }}>
    {[["Dealer orders", summary?.orders || 0], ["Customer sales (ordered)", money(summary?.customerSales)], ["Margin on paid orders", money(summary?.retained)], ["Still owed to Tier One", money(summary?.owed)], ["Paid to Tier One", money(summary?.paid)]].map(([label, value]) =>
      <div key={label} style={{ ...DEALER_PANEL_STYLE, marginBottom: 0, padding: 16 }}><div style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{label}</div><strong style={{ fontSize: 25 }}>{value}</strong></div>)}
  </div>;
}

function DealerOrders({ orders, staff = false }) {
  const navigate = useNavigate();
  return <div style={DEALER_PANEL_STYLE}><h2 style={{ marginTop: 0 }}>Dealer orders</h2>
    <p>Each order keeps its original pricing. Cancelled and refunded orders are excluded from totals. Customer sales are based on the quoted price; payment collected by the dealer is not verified by Tier One.</p>
    {!orders?.length && <p>No dealer orders yet.</p>}
    {(orders || []).map(order => <details key={order.id} style={{ borderTop: '1px solid var(--border)', padding: '16px 0' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>{order.order_number} · {order.dealer_sale.customerReference} · {money(order.total)} to Tier One · {order.payment_status.replaceAll('_', ' ')}</summary>
      <p>{new Date(order.created_at).toLocaleDateString('en-US')} · {isLocalHandoff(order) ? 'Dealer pickup' : 'Shipping'} · Fulfillment: {order.fulfillment_status.replaceAll('_', ' ')}</p>
      {order.payment_status === 'PAID' && <p>Tier One received: {money(order.payment_amount_received ?? order.total)} · Remaining owed: {money(Math.max(0, Number(order.total) - Number(order.payment_amount_received ?? order.total)))}</p>}
      {order.estimated_ship_date && <p>Estimated ship date: {formatShipDate(order.estimated_ship_date)}</p>}
      <DealerOrderBreakdown sale={order.dealer_sale} />
      {order.dealer_sale.retailItems.map((line, index) => <div key={line.id} style={{ padding: '6px 0' }}>{line.name} {line.dose} ×{line.qty} · Customer {money(line.lineTotal)} · Dealer {money(order.dealer_sale.dealerItems[index].lineTotal)}{order.dealer_sale.discount ? ' before code' : ''}</div>)}
      {!staff && order.payment_status === 'AWAITING_PAYMENT' && <DealerPaymentInstructions method={Object.keys(CHECKOUT_PAYMENT_METHODS).find(key => CHECKOUT_PAYMENT_METHODS[key] === order.payment_method) || 'zelle'} total={order.total} orderNumber={order.order_number} />}
      {staff && <button style={DEALER_BUTTON_STYLE} onClick={() => navigate(`/admin/orders?q=${encodeURIComponent(order.order_number)}`)}>Open order to confirm payment / fulfill</button>}
    </details>)}
  </div>;
}

function DealerDeskPage() {
  useRouteMeta('/dealer');
  const { user, session, profile } = useAuth();
  const navigate = useNavigate();
  const token = session?.access_token;
  const [desk, setDesk] = useState(null);
  const [error, setError] = useState('');
  const [items, setItems] = useState([]);
  const [productId, setProductId] = useState(PRODUCTS[0].id);
  const [qty, setQty] = useState(1);
  const [reference, setReference] = useState('');
  const [delivery, setDelivery] = useState('LOCAL_HANDOFF');
  const [recipient, setRecipient] = useState({ name: '', phone: '', address: '', city: '', state: '', zip: '' });
  const [method, setMethod] = useState('zelle');
  const [acknowledged, setAcknowledged] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(null);
  const [discountInput, setDiscountInput] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState(null);
  const [appliedShipping, setAppliedShipping] = useState(null);
  const [discountError, setDiscountError] = useState('');
  const [discountLoading, setDiscountLoading] = useState(false);
  const [pending, setPending] = useState(() => readDealerPending(sessionStorage, user?.id));
  const submitting = useRef(false);
  const availability = useProductAvailability();
  const load = useCallback(async (offset = 0) => {
    try {
      const data = await dealerApi(token, `?offset=${offset}`);
      setDesk(previous => offset ? { ...data, orders: [...(previous?.orders || []), ...data.orders] } : data);
      setError('');
    } catch (err) { setError(err.message); }
  }, [token]);
  useEffect(() => {
    // load awaits a server response before setting state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (token) load();
  }, [token, load]);
  const quote = desk?.dealer?.active ? dealerQuote(items, desk.dealer.percent_off, delivery, { discount: appliedDiscount, freeShipping: !!appliedShipping }) : null;
  const backorder = items.some(item => availability?.some(stock => stock.id === item.id && stock.available < item.qty));

  async function applyDealerCode() {
    const code = discountInput.trim().toUpperCase();
    if (!code) { setDiscountError('Enter a discount code.'); return; }
    if (discountLoading || pending) return;
    if (code === appliedDiscount?.code || code === appliedShipping?.code) { setDiscountError('That code is already applied.'); return; }
    setDiscountLoading(true); setDiscountError('');
    try {
      const response = await fetch('/.netlify/functions/validate-discount', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ code }),
      });
      const data = await response.json().catch(() => ({ valid: false, error: 'Could not reach discount service. Try again.' }));
      if (!response.ok || !data.valid) throw new Error(data.error || 'Invalid discount code.');
      if (isShippingDiscountCode(data.code)) {
        if (appliedShipping) throw new Error('A free-shipping code is already applied. Remove it before adding another.');
        setAppliedShipping(data);
      } else {
        if (appliedDiscount) throw new Error('A discount code is already applied. Remove it before adding another.');
        setAppliedDiscount(data);
      }
      setDiscountInput('');
    } catch (err) { setDiscountError(err.message || 'Could not reach discount service. Try again.'); }
    finally { setDiscountLoading(false); }
  }

  function addItem() {
    const count = Number(qty);
    if (!Number.isInteger(count) || count < 1 || count > MAX_CART_QUANTITY) { setError('Choose a quantity from 1 to 99.'); return; }
    setItems(previous => {
      const exists = previous.find(item => item.id === productId);
      return exists ? previous.map(item => item.id === productId ? { ...item, qty: Math.min(MAX_CART_QUANTITY, item.qty + count) } : item) : [...previous, { id: productId, qty: count }];
    });
    setError('');
  }

  async function placeOrder(event) {
    event.preventDefault();
    if (submitting.current || discountLoading || !turnstileToken || !acknowledged) return;
    submitting.current = true; setBusy(true); setError('');
    let payload = pending;
    try {
      if (!payload) {
        if (!quote || !items.length) throw new Error('Add products first.');
        const random = new Uint32Array(1);
        globalThis.crypto.getRandomValues(random);
        const date = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' }).replaceAll('-', '').slice(2);
        const customer = delivery === 'SHIP_TO_CUSTOMER' ? { ...recipient, email: user.email } : {
          name: profile?.full_name || desk.dealer.display_name, email: user.email, phone: profile?.phone || recipient.phone,
          address: profile?.address || (delivery === 'LOCAL_HANDOFF' ? 'Local pickup' : ''),
          city: profile?.city || (delivery === 'LOCAL_HANDOFF' ? 'Local pickup' : ''),
          state: profile?.state || (delivery === 'LOCAL_HANDOFF' ? 'AZ' : ''),
          zip: profile?.zip || (delivery === 'LOCAL_HANDOFF' ? 'N/A' : ''),
        };
        if (Object.values(customer).some(value => !String(value).trim())) throw new Error('Complete your account phone and shipping details, or enter the customer delivery details.');
        payload = { orderNumber: `T1B-${date}-${100000 + random[0] % 900000}`, items, customer, paymentMethod: method, discountCodes: [appliedDiscount?.code, appliedShipping?.code].filter(Boolean), dealerOrder: true, dealerDelivery: delivery, customerReference: reference, quotedDealerTotal: quote.dealerTotal, quotedCustomerTotal: quote.customerTotal };
        // Persist before sending. Refresh/network retries reuse the same order
        // reference and immutable input rather than placing another order.
        sessionStorage.setItem(`t1b-dealer-pending-${user.id}`, JSON.stringify(payload));
        setPending(payload);
      }
      const response = await fetch('/.netlify/functions/create-order', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...payload, researchAcknowledged: acknowledged, turnstileToken }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        if ([400, 401, 403, 409].includes(response.status)) { sessionStorage.removeItem(`t1b-dealer-pending-${user.id}`); setPending(null); }
        throw new Error(result.error || 'Order could not be saved. Retry this order.');
      }
      setConfirmed({ ...result, paymentMethod: payload.paymentMethod });
      try { sessionStorage.removeItem(`t1b-dealer-pending-${user.id}`); } catch { /* saved order stays visible below */ }
      setPending(null); setItems([]); setReference(''); setAcknowledged(false);
      setAppliedDiscount(null); setAppliedShipping(null); setDiscountInput(''); setDiscountError('');
      await load();
    } catch (err) { setError(err.message); }
    finally { submitting.current = false; setBusy(false); setTurnstileToken(''); setTurnstileReset(value => value + 1); }
  }

  return <div style={{ maxWidth: 1100, margin: '0 auto', padding: '120px 24px 80px', color: 'var(--text-primary)', fontFamily: "'Rajdhani', sans-serif", fontSize: 17 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginBottom: 20 }}><h1 style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 26 }}>Dealer Desk</h1><button style={DEALER_BUTTON_STYLE} onClick={() => navigate('/account')}>My Account</button></div>
    {error && <p role="alert" style={{ color: '#ff9e9e' }}>{error}</p>}
    {!desk && <button style={DEALER_BUTTON_STYLE} onClick={() => load()}>Load dealer details</button>}
    {desk && !desk.dealer && <p>Dealer access has not been enabled for this account. Contact Tier One to set it up.</p>}
    {desk?.dealer && <>
      <p>{desk.dealer.display_name} · You keep {desk.dealer.percent_off}% of the product total after any discount code. You collect customer payment and pay Tier One the remaining product amount plus shipping. Quantity pricing and any active sale are included.</p>
      <DealerStats summary={desk.summary} />
      <button style={{ ...DEALER_BUTTON_STYLE, marginBottom: 16 }} onClick={() => load()}>Refresh orders and balance</button>
      {!desk.dealer.active && <p>Dealer ordering is paused. Your previous orders remain available.</p>}
      {confirmed && <div style={DEALER_PANEL_STYLE}><h2>Order saved · {confirmed.orderNumber}</h2><p>{confirmed.paymentStatus === 'AWAITING_PAYMENT' ? 'Awaiting your dealer payment. Include this order number in the payment memo.' : 'Your dealer payment is already recorded. Check fulfillment in your order history.'}</p><DealerOrderBreakdown sale={confirmed.dealerSale} />
        {confirmed.estimatedShipDate && <p>On backorder · Estimated availability: {formatShipDate(confirmed.estimatedShipDate)}</p>}
        {!confirmed.receiptSent && <p>Your receipt email is pending. Your order is saved and appears below.</p>}
        {confirmed.paymentStatus === 'AWAITING_PAYMENT' && <DealerPaymentInstructions method={confirmed.paymentMethod} total={confirmed.totals.total} orderNumber={confirmed.orderNumber} />}
        <button style={DEALER_BUTTON_STYLE} onClick={() => setConfirmed(null)}>Start another customer order</button>
      </div>}
      {(desk.dealer.active || pending) && !confirmed && <form onSubmit={placeOrder} style={DEALER_PANEL_STYLE}>
        <h2 style={{ marginTop: 0 }}>New customer order</h2>
        <p>Use this desk for dealer orders. The regular storefront checkout keeps its regular prices.</p>
        {pending && <div><p>A previous submission needs a retry: {pending.orderNumber}. Retry with the original saved details to recover it safely.</p><p>Customer: {pending.customerReference} · Collect {money(pending.quotedCustomerTotal)} · Pay Tier One {money(pending.quotedDealerTotal)} · {DEALER_DELIVERY_LABELS[pending.dealerDelivery]}</p>{!!pending.discountCodes.length && <p>Codes: {pending.discountCodes.join(', ')}</p>}{pending.items.map(item => <p key={item.id}>{PRODUCTS.find(product => product.id === item.id)?.name || item.id} ×{item.qty}</p>)}</div>}
        <fieldset disabled={busy || discountLoading || !!pending} style={{ border: 0, padding: 0, margin: 0 }}>
          <label style={AUTH_LABEL_STYLE}>Customer name / reference<input required maxLength={120} value={reference} onChange={event => setReference(event.target.value)} style={AUTH_INPUT_STYLE} placeholder="e.g. Jordan — October order" /></label>
          <label style={AUTH_LABEL_STYLE}>Delivery<select value={delivery} onChange={event => setDelivery(event.target.value)} style={AUTH_INPUT_STYLE}>
            <option value="LOCAL_HANDOFF">I pick up and hand-deliver — no shipping charge</option><option value="SHIP_TO_DEALER">Ship to me — use my account address</option><option value="SHIP_TO_CUSTOMER">Ship directly to my customer</option>
          </select></label>
          {delivery === 'SHIP_TO_DEALER' && <p>Shipping to {[profile?.address, profile?.city, profile?.state, profile?.zip].filter(Boolean).join(', ') || 'your saved account address'}. <Link to="/account">Edit your address</Link>.</p>}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '20px 0' }}>
            <select aria-label="Product" value={productId} onChange={event => setProductId(event.target.value)} style={{ ...AUTH_INPUT_STYLE, flex: '1 1 240px', width: 'auto' }}>{PRODUCTS.map(product => <option key={product.id} value={product.id}>{product.name} {product.dose}</option>)}</select>
            <input aria-label="Quantity" type="number" min="1" max="99" step="1" value={qty} onChange={event => setQty(event.target.value)} style={{ ...AUTH_INPUT_STYLE, width: 90 }} />
            <button type="button" onClick={addItem} style={DEALER_BUTTON_STYLE}>Add product</button>
          </div>
          {quote?.retailItems.map((line, index) => <div key={line.id} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, borderTop: '1px solid var(--border)', padding: '14px 0' }}>
            <div><strong>{line.name} {line.dose} ×{line.qty}</strong>{!appliedDiscount && <div>Per vial: charge {money(line.unitPrice)} · pay Tier One {money(quote.dealerItems[index].unitPrice)} · keep {money(line.unitPrice - quote.dealerItems[index].unitPrice)}</div>}<div>Line total{appliedDiscount ? ' before code' : ''}: customer {money(line.lineTotal)} · dealer {money(quote.dealerItems[index].lineTotal)}</div></div>
            <button type="button" onClick={() => setItems(previous => previous.filter(item => item.id !== line.id))} style={DEALER_BUTTON_STYLE}>Remove</button>
          </div>)}
          <div style={{ margin: '20px 0' }}>
            <label style={AUTH_LABEL_STYLE}>Discount code<input aria-label="Dealer discount code" maxLength={64} value={discountInput} onChange={event => setDiscountInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); applyDealerCode(); } }} style={AUTH_INPUT_STYLE} /></label>
            <button type="button" onClick={applyDealerCode} disabled={isSaleActive()} style={DEALER_BUTTON_STYLE}>{discountLoading ? 'Checking code…' : 'Apply code'}</button>
            {[appliedDiscount, appliedShipping].filter(Boolean).map(applied => <p key={applied.code}>{applied.code} · {isShippingDiscountCode(applied.code) ? 'Free shipping' : applied.label}<button type="button" onClick={() => { if (isShippingDiscountCode(applied.code)) setAppliedShipping(null); else setAppliedDiscount(null); setDiscountError(''); }} style={{ ...DEALER_BUTTON_STYLE, marginLeft: 12 }}>Remove code {applied.code}</button></p>)}
            {isSaleActive() && <p>Discount codes are unavailable during the current sitewide sale.</p>}
            {discountError && <p role="alert" style={{ color: '#ff9e9e' }}>{discountError}</p>}
          </div>
          {quote && <DealerOrderBreakdown sale={{ ...quote, dealerName: desk.dealer.display_name, customerReference: reference || 'New customer', delivery, discount: appliedDiscount, discountCodes: [appliedDiscount?.code, appliedShipping?.code].filter(Boolean) }} />}
          {backorder && <p style={{ color: '#fbbf24' }}>This order includes backordered stock. Estimated availability: {formatShipDate(estimatedBackorderDate())}. The full order waits until all items are available.</p>}
          <p>Shipping: {money(quote?.shipping)}. You keep the displayed difference if you collect the quoted customer total. Any price reduction or payment-app fee you absorb reduces your earnings.</p>
          {delivery === 'SHIP_TO_CUSTOMER' ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12 }}>{Object.keys(recipient).map(field => <label key={field} style={AUTH_LABEL_STYLE}>{field === 'name' ? 'Recipient name' : field}<input required maxLength={field === 'address' ? 200 : field === 'name' ? 120 : field === 'phone' ? 40 : field === 'zip' ? 20 : 100} value={recipient[field]} onChange={event => setRecipient(previous => ({ ...previous, [field]: event.target.value }))} style={AUTH_INPUT_STYLE} /></label>)}</div> : !profile?.phone && <label style={AUTH_LABEL_STYLE}>Your phone<input required value={recipient.phone} onChange={event => setRecipient(previous => ({ ...previous, phone: event.target.value }))} style={AUTH_INPUT_STYLE} /></label>}
          <label style={AUTH_LABEL_STYLE}>How you will pay Tier One<select value={method} onChange={event => setMethod(event.target.value)} style={AUTH_INPUT_STYLE}><option value="zelle">Zelle</option><option value="cashapp">Cash App</option><option value="venmo">Venmo</option></select></label>
        </fieldset>
        <label style={{ display: 'block', margin: '20px 0' }}><input type="checkbox" required checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} /> I understand all products are for research and laboratory use only, not for human consumption.</label>
        <TurnstileField onToken={setTurnstileToken} resetKey={turnstileReset} />
        <button type="submit" disabled={busy || discountLoading || !acknowledged || !turnstileToken || (!pending && !items.length)} style={{ ...DEALER_BUTTON_STYLE, opacity: busy || discountLoading || !acknowledged || !turnstileToken ? 0.5 : 1 }}>{busy ? 'Saving order…' : pending ? 'Retry saved order' : `Place dealer order · Pay ${money(quote?.dealerTotal)}`}</button>
      </form>}
      <DealerOrders orders={desk.orders} />
      {desk.nextOffset !== null && desk.nextOffset !== undefined && <button style={DEALER_BUTTON_STYLE} onClick={() => load(desk.nextOffset)}>Load older orders</button>}
    </>}
  </div>;
}

function DealerPaymentInstructions({ method, total, orderNumber }) {
  if (method === 'zelle') return <div style={{ marginBottom: 24 }}><p>Send <strong>{money(total)}</strong> via Zelle to <strong>TIER ONE BIO LLC / TierOneBio</strong>. Memo: {orderNumber}. Tier One verifies receipt before release.</p><div style={{ width: 'min(100%, 300px)', aspectRatio: '1 / 1', overflow: 'hidden', position: 'relative', margin: '16px 0', background: '#fff', border: '8px solid #fff', boxSizing: 'border-box' }}><img src="/zelle-tier-one-bio-qr.jpg" alt="Tier One business Zelle QR code" width="1035" height="1280" style={{ position: 'absolute', display: 'block', width: '153.33%', maxWidth: 'none', height: 'auto', left: '-26.67%', top: '-44.44%' }} /></div><p>On this same phone, search your bank’s Zelle for TierOneBio and verify TIER ONE BIO LLC.</p></div>;
  const url = method === 'venmo' ? `https://venmo.com/u/TierOneBio?txn=pay&amount=${Number(total).toFixed(2)}&note=${encodeURIComponent(orderNumber)}` : `https://cash.app/$TierOneBio/${Number(total).toFixed(2)}`;
  return <p><a href={url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--red-primary)', fontWeight: 700 }}>Pay {money(total)} using {method === 'venmo' ? 'Venmo' : 'Cash App'}</a> · Memo: {orderNumber}</p>;
}

function AdminDealersPage() {
  const { session, user, isLoggedIn, loading } = useAuth();
  const navigate = useNavigate();
  const staff = hasOrderManagerRole(user);
  useRouteMeta('/admin/dealers', { revealStaffTitle: !loading && staff });
  const [dealers, setDealers] = useState([]);
  const [email, setEmail] = useState('');
  const [selected, setSelected] = useState(null);
  const [name, setName] = useState('');
  const [rate, setRate] = useState(60);
  const [active, setActive] = useState(true);
  const [desk, setDesk] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const token = session?.access_token;
  const loadDealers = useCallback(async () => {
    try { const data = await dealerApi(token, '?staff=1'); setDealers(data.dealers); }
    catch (error) { setNotice(error.message); }
  }, [token]);
  useEffect(() => { if (!loading && !isLoggedIn) navigate('/login?redirect=/admin/dealers', { replace: true }); }, [loading, isLoggedIn, navigate]);
  useEffect(() => {
    // loadDealers awaits a server response before setting state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (token && staff) loadDealers();
  }, [token, staff, loadDealers]);

  async function selectDealer(dealer, offset = 0) {
    setBusy(true); setNotice('');
    if (!offset) { setDesk(null); setSelected({ id: dealer.user_id, email: dealer.email }); setName(dealer.display_name); setRate(dealer.percent_off); setActive(dealer.active); }
    try { const data = await dealerApi(token, `?dealerId=${dealer.user_id}&offset=${offset}`); setDesk(previous => offset ? { ...data, orders: [...previous.orders, ...data.orders] } : data); }
    catch (error) { setDesk(null); setNotice(error.message); }
    finally { setBusy(false); }
  }

  async function findAccount(event) {
    event.preventDefault(); setBusy(true); setNotice(''); setDesk(null); setSelected(null);
    try {
      const data = await dealerApi(token, `?staff=1&email=${encodeURIComponent(email.trim())}`);
      if (!data.customer) throw new Error('No account found for that exact email. Ask the dealer to create an account first.');
      const existing = data.dealers.find(dealer => dealer.user_id === data.customer.id);
      if (existing) await selectDealer(existing);
      else { setSelected(data.customer); setName(data.customer.full_name || ''); setRate(60); setActive(true); }
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }

  async function save(event) {
    event.preventDefault(); setBusy(true); setNotice('');
    try {
      const result = await dealerApi(token, '', { userId: selected.id, name, percentOff: Number(rate), active });
      await loadDealers(); await selectDealer(result.dealer);
      setNotice('Dealer settings saved. New orders use this rate; past orders keep their original prices.');
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }

  if (loading || !isLoggedIn) return null;
  if (!staff) return <div style={{ padding: '120px 24px' }}>This account does not have staff access.</div>;
  return <div style={{ maxWidth: 1100, margin: '0 auto', padding: '120px 24px 80px', fontFamily: "'Rajdhani', sans-serif", color: 'var(--text-primary)', fontSize: 17 }}>
    <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 26 }}>Dealers</h1>
    <p>Set each dealer’s discount and track the amount they pay Tier One. Confirm their dealer payment and complete pickup/shipping in Orders.</p>
    {notice && <p role="status" style={{ color: '#fbbf24' }}>{notice}</p>}
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 24 }}>{dealers.map(dealer => <button key={dealer.user_id} disabled={busy} onClick={() => selectDealer(dealer)} style={DEALER_BUTTON_STYLE}>{dealer.display_name} · {dealer.percent_off}% off{!dealer.active ? ' · Paused' : ''}</button>)}</div>
    <form onSubmit={findAccount} style={DEALER_PANEL_STYLE}><label style={AUTH_LABEL_STYLE}>Find an existing customer by exact email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} style={AUTH_INPUT_STYLE} /></label><button disabled={busy} style={DEALER_BUTTON_STYLE}>Find account</button></form>
    {selected && <form onSubmit={save} style={DEALER_PANEL_STYLE}><h2>Dealer settings</h2>
      <p>Selected account: {selected.email || name}</p>
      <label style={AUTH_LABEL_STYLE}>Dealer name<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} style={AUTH_INPUT_STYLE} /></label>
      <label style={AUTH_LABEL_STYLE}>Percent off current product price<input type="number" required min="0.01" max="99.99" step="0.01" value={rate} onChange={event => setRate(event.target.value)} style={AUTH_INPUT_STYLE} /></label>
      <p>For a $100 product: dealer pays {money(100 - Number(rate))} and keeps {money(Number(rate))} at the quoted customer price. Shipping is separate. This applies after quantity pricing and any active sale.</p>
      <label style={{ display: 'block', marginBottom: 16 }}><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} /> Dealer ordering enabled</label>
      <button disabled={busy} style={DEALER_BUTTON_STYLE}>{busy ? 'Saving…' : 'Save dealer settings'}</button>
    </form>}
    {desk && <><DealerStats summary={desk.summary} /><DealerOrders orders={desk.orders} staff />{desk.nextOffset !== null && <button disabled={busy} style={DEALER_BUTTON_STYLE} onClick={() => selectDealer(desk.dealer, desk.nextOffset)}>Load older orders</button>}</>}
  </div>;
}

function AccountPage() {
  const navigate = useNavigate();
  const { user, session, profile, isLoggedIn, loading: authLoading, signOut, updatePassword, refreshProfile } = useAuth();
  useRouteMeta("/account");

  const [form, setForm] = useState({ full_name: "", phone: "", address: "", city: "", state: "", zip: "" });
  const [orders, setOrders] = useState(null); // null = loading
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordMessage, setPasswordMessage] = useState({ type: "", text: "" });
  const [changingPassword, setChangingPassword] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 700);
  const canManageOrders = hasOrderManagerRole(user);
  const [dealerAccount, setDealerAccount] = useState(null);
  useEffect(() => {
    if (!session?.access_token) return;
    let active = true;
    fetch('/.netlify/functions/dealers', { headers: { Authorization: `Bearer ${session.access_token}` } })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (active) setDealerAccount(data?.dealer || null); }).catch(() => {});
    return () => { active = false; };
  }, [session?.access_token]);
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 700);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);

  // Guard: send anonymous visitors to sign in.
  useEffect(() => {
    if (!authLoading && !isLoggedIn) navigate("/login?redirect=/account", { replace: true });
  }, [authLoading, isLoggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Populate the editable form once the profile loads from the DB.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (profile) setForm({
      full_name: profile.full_name || "",
      phone: profile.phone || "",
      address: profile.address || "",
      city: profile.city || "",
      state: profile.state || "",
      zip: profile.zip || "",
    });
  }, [profile]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    supabase.from("orders").select("*").eq("user_id", user.id).order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) console.error("Load orders error:", error);
        setOrders(data || []);
      });
    return () => { active = false; };
  }, [user, profile]);

  async function saveProfile(e) {
    e.preventDefault();
    setSaving(true); setSaved(false); setSaveError("");
    try {
      const fields = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()]));
      const { error } = await supabase.from("profiles").update(fields).eq("id", user.id).select("id").single();
      if (error) throw error;
      await refreshProfile();
      setSaved(true);
    } catch (error) {
      setSaveError(error?.message === "incomplete_order_contact"
        ? "Please keep your name, phone and full delivery address filled in for your open orders."
        : "We couldn’t confirm your changes. Check your connection and try again before shipping.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    navigate("/");
  }

  async function changePassword(e) {
    e.preventDefault();
    setPasswordMessage({ type: "", text: "" });
    if (newPassword.length < 10) { setPasswordMessage({ type: "error", text: "Password must be at least 10 characters." }); return; }
    if (newPassword !== confirmNewPassword) { setPasswordMessage({ type: "error", text: "The passwords do not match." }); return; }
    setChangingPassword(true);
    const { error } = await updatePassword(newPassword);
    setChangingPassword(false);
    if (error) { setPasswordMessage({ type: "error", text: error.message || "We couldn't update your password." }); return; }
    setNewPassword(""); setConfirmNewPassword("");
    setPasswordMessage({ type: "success", text: "Password updated successfully." });
  }

  if (authLoading || !isLoggedIn) return null;

  return (
    <div style={{ maxWidth: 820, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 32 }}>
        <div>
          <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 600, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 10 }}>MY ACCOUNT</div>
          <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 28, color: "var(--text-primary)" }}>{profile?.full_name || user.email}</h2>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {canManageOrders && (
            <button onClick={() => navigate("/admin/orders")} style={{ padding: "10px 22px", background: "var(--red-primary)", border: "1px solid var(--red-primary)", color: "#fff", fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 11, letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer" }}>Manage Orders</button>
          )}
          {dealerAccount && <button onClick={() => navigate('/dealer')} style={DEALER_BUTTON_STYLE}>Dealer Desk</button>}
          <button onClick={handleSignOut} style={{
            padding: "10px 22px",
            background: "transparent",
            border: "1px solid var(--border)",
            color: "var(--text-secondary)",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 11,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
          }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = "var(--red-primary)"; e.currentTarget.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.color = "var(--text-secondary)"; }}
          >Sign Out</button>
        </div>
      </div>

      {/* Profile / default shipping details */}
      <div style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.4)", padding: "28px", marginBottom: 32 }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 13, fontWeight: 700, letterSpacing: "0.12em", color: "var(--text-primary)", textTransform: "uppercase", marginBottom: 6 }}>Profile & Shipping</div>
        <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, color: "var(--text-dim)", margin: "0 0 20px" }}>Changes apply at checkout and to matching open orders until label purchase begins. Separate delivery addresses and existing labels stay unchanged. Check your order below after saving.</p>
        <form onSubmit={saveProfile} onChange={() => { setSaved(false); setSaveError(""); }} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label style={AUTH_LABEL_STYLE}>Full Name</label>
            <input type="text" disabled={saving} maxLength={120} value={form.full_name} onChange={e => setForm(p => ({ ...p, full_name: e.target.value }))} style={AUTH_INPUT_STYLE} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>
            <div>
              <label style={AUTH_LABEL_STYLE}>Email</label>
              <input type="email" value={user.email} disabled style={{ ...AUTH_INPUT_STYLE, opacity: 0.6, cursor: "not-allowed" }} />
            </div>
            <div>
              <label style={AUTH_LABEL_STYLE}>Phone</label>
              <input type="tel" disabled={saving} maxLength={40} value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} style={AUTH_INPUT_STYLE} />
            </div>
          </div>
          <div>
            <label style={AUTH_LABEL_STYLE}>Street Address</label>
            <input type="text" disabled={saving} maxLength={200} value={form.address} onChange={e => setForm(p => ({ ...p, address: e.target.value }))} style={AUTH_INPUT_STYLE} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr 1fr", gap: 16 }}>
            <div>
              <label style={AUTH_LABEL_STYLE}>City</label>
              <input type="text" disabled={saving} maxLength={100} value={form.city} onChange={e => setForm(p => ({ ...p, city: e.target.value }))} style={AUTH_INPUT_STYLE} />
            </div>
            <div>
              <label style={AUTH_LABEL_STYLE}>State</label>
              <input type="text" disabled={saving} maxLength={100} value={form.state} onChange={e => setForm(p => ({ ...p, state: e.target.value }))} style={AUTH_INPUT_STYLE} />
            </div>
            <div>
              <label style={AUTH_LABEL_STYLE}>Zip</label>
              <input type="text" disabled={saving} maxLength={20} value={form.zip} onChange={e => setForm(p => ({ ...p, zip: e.target.value }))} style={AUTH_INPUT_STYLE} />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <button type="submit" disabled={saving} style={{
              padding: "13px 32px",
              background: saving ? "rgba(196,30,42,0.3)" : "var(--red-primary)",
              border: "1px solid var(--red-primary)",
              color: "#fff",
              fontFamily: "'Orbitron', sans-serif",
              fontWeight: 700,
              fontSize: 12,
              letterSpacing: "0.15em",
              textTransform: "uppercase",
              cursor: saving ? "not-allowed" : "pointer",
              transition: "all 0.2s",
            }}>{saving ? "Saving…" : "Save Changes"}</button>
            {saved && <span role="status" style={{ color: "#22c55e", fontSize: 15, fontWeight: 600 }}>✓ Profile saved</span>}
            {saveError && <span role="alert" style={{ color: "#ff8484" }}>{saveError}</span>}
          </div>
        </form>
      </div>

      <div style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.4)", padding: "28px", marginBottom: 32 }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 13, fontWeight: 700, letterSpacing: "0.12em", color: "var(--text-primary)", textTransform: "uppercase", marginBottom: 6 }}>Change Password</div>
        <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, color: "var(--text-dim)", margin: "0 0 20px" }}>Use at least 10 characters for your new password.</p>
        <form onSubmit={changePassword} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>
            <div><label style={AUTH_LABEL_STYLE}>New Password</label><input type="password" required value={newPassword} onChange={e => setNewPassword(e.target.value)} style={AUTH_INPUT_STYLE} autoComplete="new-password" /></div>
            <div><label style={AUTH_LABEL_STYLE}>Confirm New Password</label><input type="password" required value={confirmNewPassword} onChange={e => setConfirmNewPassword(e.target.value)} style={AUTH_INPUT_STYLE} autoComplete="new-password" /></div>
          </div>
          {passwordMessage.text && <div style={{ color: passwordMessage.type === "success" ? "#22c55e" : "#ff6b6b", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, fontWeight: 600 }}>{passwordMessage.text}</div>}
          <div><button type="submit" disabled={changingPassword} style={{ padding: "13px 32px", background: changingPassword ? "rgba(196,30,42,0.3)" : "var(--red-primary)", border: "1px solid var(--red-primary)", color: "#fff", fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: "0.15em", textTransform: "uppercase", cursor: changingPassword ? "not-allowed" : "pointer" }}>{changingPassword ? "Updating…" : "Update Password"}</button></div>
        </form>
      </div>

      {/* Order history */}
      <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 13, fontWeight: 700, letterSpacing: "0.12em", color: "var(--text-primary)", textTransform: "uppercase", marginBottom: 16 }}>Order History</div>
      {orders === null ? (
        <p style={{ fontFamily: "'Rajdhani', sans-serif", color: "var(--text-dim)" }}>Loading your orders…</p>
      ) : orders.length === 0 ? (
        <div style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.4)", padding: "32px", textAlign: "center" }}>
          <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--text-secondary)", margin: "0 0 16px" }}>You haven't placed any orders yet.</p>
          <button onClick={() => navigate("/products")} style={{
            padding: "12px 28px",
            background: "var(--red-primary)",
            border: "1px solid var(--red-primary)",
            color: "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
          }}>Browse Products</button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {orders.map(o => {
            const statusColors = orderStatusColors(o.status);
            return (
            <div key={o.id} style={{ border: "1px solid var(--border)", background: "rgba(17,17,17,0.4)", padding: "20px 24px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 14, paddingBottom: 14, borderBottom: "1px solid var(--border)" }}>
                <div>
                  <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 16, fontWeight: 800, color: "var(--red-primary)", letterSpacing: "0.05em" }}>{o.order_number}</div>
                  <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)", marginTop: 2 }}>{formatOrderDate(o.created_at)}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span style={{
                    display: "inline-block",
                    padding: "4px 12px",
                    border: `1px solid ${statusColors.border}`,
                    background: statusColors.background,
                    color: statusColors.color,
                    fontFamily: "'Orbitron', sans-serif",
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.12em",
                    textTransform: "uppercase",
                  }}>{formatStatusLabel(o.status)}</span>
                  {o.estimated_ship_date && o.payment_status !== "CANCELLED" && <div style={{ color: "#fbbf24", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, marginTop: 8 }}>{o.backorder_pending ? "On Backorder · " : ""}Estimated ship date: {formatShipDate(o.estimated_ship_date)}</div>}
                  <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 18, fontWeight: 800, color: "var(--text-primary)", marginTop: 8 }}>${Number(o.total).toFixed(2)}</div>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {(o.items || []).map((it, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-secondary)" }}>
                    <span>{it.name} {it.dose} <span style={{ color: "var(--text-dim)" }}>×{it.qty}</span></span>
                    <span>${Number(it.lineTotal).toFixed(2)}</span>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 12, fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)" }}>
                Payment method: {o.payment_method} · {isLocalHandoff(o) ? "Local handoff" : "Ship to " + [o.ship_address, o.ship_city, o.ship_state, o.ship_zip].filter(Boolean).join(", ")}
              </div>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function formatOrderDate(iso) {
  try {
    return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

// ─── Age Verification Gate ────────────────────────────────────────────────────

function NotFoundPage() {
  usePageMeta("Page Not Found", "The page you're looking for doesn't exist.", { noindex: true });
  const navigate = useNavigate();
  return (
    <div style={{
      maxWidth: 600,
      margin: "0 auto",
      padding: "160px 24px 80px",
      textAlign: "center",
    }}>
      <div style={{
        fontFamily: "'Orbitron', sans-serif",
        fontWeight: 900,
        fontSize: 80,
        color: "var(--red-primary)",
        marginBottom: 16,
        opacity: 0.3,
      }}>404</div>
      <h1 style={{
        fontFamily: "'Orbitron', sans-serif",
        fontWeight: 800,
        fontSize: 24,
        letterSpacing: "0.05em",
        marginBottom: 16,
      }}>PAGE NOT FOUND</h1>
      <p style={{
        fontFamily: "'Rajdhani', sans-serif",
        fontSize: 17,
        color: "var(--text-secondary)",
        lineHeight: 1.7,
        marginBottom: 32,
      }}>The page you're looking for doesn't exist or has been moved.</p>
      <button onClick={() => navigate("/")} style={{
        padding: "14px 36px",
        background: "var(--red-primary)",
        border: "1px solid var(--red-primary)",
        color: "#fff",
        fontFamily: "'Orbitron', sans-serif",
        fontWeight: 700,
        fontSize: 13,
        letterSpacing: "0.15em",
        textTransform: "uppercase",
        cursor: "pointer",
      }}>Back to Home</button>
    </div>
  );
}

// ─── Policy / Info Pages ─────────────────────────────────────────────────────

function PolicyShell({ title, kicker, children }) {
  return (
    <div style={{ maxWidth: 850, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 48 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>{kicker}</div>
        <h1 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: "clamp(24px, 5vw, 36px)",
          letterSpacing: "0.04em",
          textTransform: "uppercase",
        }}>{title}</h1>
      </div>
      <div style={{
        fontFamily: "'Rajdhani', sans-serif",
        fontSize: 17,
        lineHeight: 1.8,
        color: "var(--text-secondary)",
      }}>
        {children}
      </div>
    </div>
  );
}

const policyHeadingStyle = {
  fontFamily: "'Orbitron', sans-serif",
  fontWeight: 700,
  fontSize: 16,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  color: "var(--text-primary)",
  marginTop: 32,
  marginBottom: 12,
};

function ShippingPage() {
  useRouteMeta("/shipping");
  return (
    <>
      <PolicyShell kicker="POLICY" title="Shipping">
        <p>All orders are shipped from our facility in Phoenix, Arizona via UPS or FedEx in protective bubble mailers. Lyophilized research peptides are shelf-stable at room temperature for short transit periods, so cold-pack shipping is generally unnecessary for standard ground shipping windows.</p>

        <h2 style={policyHeadingStyle}>Shipping Rates</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>$10 flat rate</strong> on orders under $200. <strong style={{ color: "#22c55e" }}>FREE shipping</strong> on all orders $200 and over (after any discounts applied).</p>

        <h2 style={policyHeadingStyle}>Processing Time</h2>
        <p>Orders placed and paid before <strong style={{ color: "var(--text-primary)" }}>2:00 PM Arizona time</strong> ship the same business day. Orders placed after 2:00 PM, on weekends, or on US holidays ship the next business day. Payment must be received and confirmed before an order is processed.</p>

        <h2 style={policyHeadingStyle}>Delivery Time</h2>
        <p>Standard ground delivery within the continental US is typically 2–5 business days from ship date. You will receive a tracking number by email once your order ships.</p>

        <h2 style={policyHeadingStyle}>Domestic Only</h2>
        <p>We currently ship to the United States only. We do not ship internationally.</p>

        <h2 style={policyHeadingStyle}>Lost or Damaged Shipments</h2>
        <p>If your package arrives damaged or fails to arrive within 10 business days of shipment, contact us at <a href="mailto:sales@tierone.bio" style={{ color: "var(--red-primary)" }}>sales@tierone.bio</a> with your order number. We will work with the carrier to resolve the issue.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function ReturnsPage() {
  useRouteMeta("/returns");
  return (
    <>
      <PolicyShell kicker="POLICY" title="Returns & Refunds">
        <p>Because every product we sell is a research-use-only laboratory compound, returns are accepted only in specific circumstances described below. By placing an order, you confirm that you are a qualified researcher purchasing for laboratory use only.</p>

        <h2 style={policyHeadingStyle}>Eligible Returns</h2>
        <p>We will replace or refund any product that:</p>
        <ul style={{ paddingLeft: 24 }}>
          <li>Arrives damaged or with broken seals</li>
          <li>Was shipped incorrectly (wrong product, wrong dose)</li>
          <li>Fails to arrive within 10 business days of the ship date</li>
        </ul>

        <h2 style={policyHeadingStyle}>Non-Returnable Items</h2>
        <p>Once a product has been opened, reconstituted, used, or otherwise altered, it cannot be returned. Change-of-mind returns are not accepted on lyophilized research compounds due to chain-of-custody and lot-integrity requirements.</p>

        <h2 style={policyHeadingStyle}>How to Request a Return</h2>
        <p>Contact <a href="mailto:sales@tierone.bio" style={{ color: "var(--red-primary)" }}>sales@tierone.bio</a> within 7 days of delivery with your order number, a description of the issue, and photos if applicable. We will respond within 1 business day with next steps.</p>

        <h2 style={policyHeadingStyle}>Refund Method</h2>
        <p>Approved refunds are issued via the original payment method (Cash App, Venmo, or Zelle) within 3 business days of resolution.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function TermsPage() {
  useRouteMeta("/terms");
  return (
    <>
      <PolicyShell kicker="LEGAL" title="Terms of Service">
        <p>By accessing or purchasing from Tier One BioSystems, you agree to the following terms.</p>

        <h2 style={policyHeadingStyle}>Eligibility</h2>
        <p>You must be at least 18 years of age and a qualified researcher, laboratory professional, or scientific institution. Products are not for human or animal consumption and are sold solely for in-vitro laboratory research use.</p>

        <h2 style={policyHeadingStyle}>Product Use</h2>
        <p>All products are research-use-only (RUO) chemicals. They are not drugs, foods, cosmetics, or dietary supplements. They have not been evaluated by the FDA. They are not intended to diagnose, treat, cure, or prevent any disease in humans or animals.</p>

        <h2 style={policyHeadingStyle}>Customer Responsibility</h2>
        <p>You are solely responsible for handling, storing, and using research compounds in accordance with applicable federal, state, and local laws and accepted laboratory safety protocols. Tier One BioSystems is not responsible for any misuse, off-label use, or violation of applicable regulations by the purchaser.</p>

        <h2 style={policyHeadingStyle}>Pricing & Availability</h2>
        <p>Prices are subject to change without notice. Inventory is subject to availability. We reserve the right to refuse, cancel, or limit orders at our sole discretion.</p>

        <h2 style={policyHeadingStyle}>Limitation of Liability</h2>
        <p>To the maximum extent permitted by law, Tier One BioSystems' liability for any claim arising from the sale or use of our products is limited to the amount paid for the product in question.</p>

        <h2 style={policyHeadingStyle}>Governing Law</h2>
        <p>These terms are governed by the laws of the State of Arizona, USA.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function PrivacyPage() {
  useRouteMeta("/privacy");
  return (
    <>
      <PolicyShell kicker="LEGAL" title="Privacy Policy">
        <p>Tier One BioSystems respects your privacy. This policy describes what information we collect and how we use it.</p>

        <h2 style={policyHeadingStyle}>Information We Collect</h2>
        <p>When you place an order, we collect the following information: name, email, phone number, shipping address, items ordered, and order total. This information is used solely to fulfill your order and communicate with you about it.</p>

        <h2 style={policyHeadingStyle}>How We Use Your Information</h2>
        <ul style={{ paddingLeft: 24 }}>
          <li>To process and ship your order</li>
          <li>To send order confirmations and shipping notifications</li>
          <li>To respond to support inquiries</li>
          <li>To comply with legal obligations</li>
        </ul>

        <h2 style={policyHeadingStyle}>Information Sharing</h2>
        <p>We do not sell, trade, or rent your personal information to third parties. We share information only with service providers required to fulfill your order (shipping carriers, email service, payment platforms) and only the information necessary for that purpose.</p>

        <h2 style={policyHeadingStyle}>Cookies & Analytics</h2>
        <p>Google Analytics is not loaded until you accept the analytics prompt. If you decline, the tracker is not added to the page. If you accept, Google Analytics may set first-party cookies on this site, including:</p>
        <ul style={{ paddingLeft: 24 }}>
          <li><code>_ga</code> — distinguishes unique visitors</li>
          <li><code>_ga_HY1FDLSRTJ</code> — keeps track of the current analytics session</li>
        </ul>
        <p>We use these counts to understand site traffic. Advertising cookies from DoubleClick are not used. You can change a stored choice at any time with Cookie Settings in the site footer. Rejecting analytics stops the tracker and removes the Google Analytics cookies.</p>
        <p>We also use localStorage in your browser to remember your cart and analytics choice between visits. You can clear these at any time through your browser settings.</p>

        <h2 style={policyHeadingStyle}>Data Security</h2>
        <p>Order data is transmitted over HTTPS, stored in Supabase, and sent through Resend for order emails. Contact-form messages are handled by Netlify Forms. Payments occur outside our site through Cash App, Venmo, or Zelle, and we never see or store payment credentials.</p>

        <h2 style={policyHeadingStyle}>Contact</h2>
        <p>For privacy questions or data deletion requests, contact <a href="mailto:sales@tierone.bio" style={{ color: "var(--red-primary)" }}>sales@tierone.bio</a>.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function SecurityPage() {
  useRouteMeta("/security");
  return (
    <>
      <PolicyShell kicker="SECURITY" title="Vulnerability Disclosure">
        <p>Tier One BioSystems welcomes good-faith reports of security issues in www.tierone.bio, its checkout, and related services. This page is the policy linked from <code>/.well-known/security.txt</code>.</p>

        <h2 style={policyHeadingStyle}>How to report</h2>
        <p>Email <a href="mailto:sales@tierone.bio" style={{ color: "var(--red-primary)" }}>sales@tierone.bio</a> with a clear description of the issue, the affected URL or function, and the steps needed to reproduce it. Do not include customer personal data, payment credentials, or exploit code that modifies live data.</p>

        <h2 style={policyHeadingStyle}>What we ask</h2>
        <ul style={{ paddingLeft: 24 }}>
          <li>Give us a reasonable chance to investigate and fix the issue before public disclosure.</li>
          <li>Do not access, change, or delete another customer&apos;s data.</li>
          <li>Do not disrupt checkout, inventory, fulfillment, or email delivery to demonstrate impact.</li>
          <li>Social engineering, physical attacks, and denial-of-service testing are out of scope.</li>
        </ul>

        <h2 style={policyHeadingStyle}>What you can expect</h2>
        <p>We will acknowledge a valid report when we can and let you know when the issue is resolved. There is no bug-bounty program. Safe harbor applies only to good-faith research that stays within this policy.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function AboutPage() {
  useRouteMeta("/about");
  return (
    <>
      <PolicyShell kicker="WHO WE ARE" title="About Tier One">
        <p>Tier One BioSystems was built around a simple idea: research peptide buyers deserve total transparency. Every product we sell is documented at the lot level — purity, peptide content, mass confirmation, and sterility — so qualified researchers can make sourcing decisions with confidence.</p>

        <h2 style={policyHeadingStyle}>What We Do</h2>
        <p>We supply research-use-only peptides and compounds for laboratory use. Our catalog focuses on the most commonly studied compounds in academic and independent research settings, sourced from US and verified international synthesis partners.</p>

        <h2 style={policyHeadingStyle}>How We're Different</h2>
        <ul style={{ paddingLeft: 24 }}>
          <li><strong style={{ color: "var(--text-primary)" }}>Lot-level COAs.</strong> Every batch is tested by independent labs, and the results are published on this site before you order.</li>
          <li><strong style={{ color: "var(--text-primary)" }}>99%+ purity standard.</strong> Released lots meet or exceed 99% purity by RP-HPLC.</li>
          <li><strong style={{ color: "var(--text-primary)" }}>US-based fulfillment.</strong> Orders ship from Phoenix, Arizona — no overseas waiting.</li>
          <li><strong style={{ color: "var(--text-primary)" }}>Direct support.</strong> Questions go straight to a real person, not a ticket queue.</li>
        </ul>

        <h2 style={policyHeadingStyle}>Research Use Only</h2>
        <p>All products are sold for in-vitro laboratory research use only. They are not drugs, supplements, or food, and they are not intended for human or animal consumption. By purchasing, you acknowledge that you are a qualified researcher and accept responsibility for proper handling and use.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function FAQPage() {
  useRouteMeta("/faq");
  const [openIdx, setOpenIdx] = useState(null);
  const items = [
    { q: "Are your products for human use?", a: "No. All Tier One BioSystems products are sold strictly for in-vitro laboratory research use only. They are not drugs, supplements, food, or cosmetics. They are not intended for human or animal consumption." },
    { q: "What is your purity standard?", a: "Released lots meet or exceed 99% purity by reverse-phase HPLC. Each lot is tested for appearance, purity, peptide content, mass confirmation (ESI-MS or MALDI-TOF), water content, residual solvents, and bacterial endotoxins. Results are published on the Lab Results page." },
    { q: "How do I view a Certificate of Analysis (COA)?", a: "Every product page has a green VIEW CERTIFICATE OF ANALYSIS button. Clicking it opens that product's most recent lot data with all test results, methods, specifications, and pass/fail status." },
    { q: "How long does shipping take?", a: "Orders paid before 2:00 PM Arizona time ship the same business day from Phoenix, AZ via UPS or FedEx. Standard ground delivery within the continental US is typically 2–5 business days." },
    { q: "Do you offer free shipping?", a: "Yes. Orders of $200 or more (after any discounts applied) ship free. Orders under $200 are charged a flat $10 shipping fee." },
    { q: "What payment methods do you accept?", a: "We accept Cash App ($TierOneBio), Venmo (@TierOneBio), and Zelle (TierOneBio / TIER ONE BIO LLC). At checkout you'll select your preferred method and follow the on-screen instructions to complete payment." },
    { q: "Why don't you accept credit cards?", a: "Most major card processors restrict research peptide sales due to category-level policy. Cash App, Venmo, and Zelle allow us to keep the catalog accessible and prices low without surprise account terminations or held funds." },
    { q: "How should I store the products?", a: "Lyophilized vials should be stored in a laboratory freezer (0°F / -18°C) for long-term storage. Once reconstituted with bacteriostatic water, store refrigerated (35–46°F / 2–8°C) and use within the storage window listed on the product page." },
    { q: "Do you offer bulk discounts?", a: "Yes. Each product has a discounted per-vial price when you order 5 or more of the same compound and dose. The bulk price is shown on every product card and product page." },
    { q: "Do you ship internationally?", a: "Not at this time. We currently ship to the United States only." },
    { q: "What if my order arrives damaged?", a: "Contact us at sales@tierone.bio within 7 days of delivery with your order number and photos. We will replace or refund eligible damaged shipments." },
    { q: "How do I reach customer support?", a: "Email sales@tierone.bio or use the Contact form. Most replies arrive within one business day." },
  ];

  return (
    <>
      <div style={{ maxWidth: 850, margin: "0 auto", padding: "120px 24px 80px" }}>
        <div style={{ textAlign: "center", marginBottom: 48 }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: "0.2em",
            color: "var(--red-primary)",
            marginBottom: 10,
          }}>HELP CENTER</div>
          <h1 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: "clamp(24px, 5vw, 36px)",
            letterSpacing: "0.04em",
            textTransform: "uppercase",
          }}>Frequently Asked Questions</h1>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {items.map((item, i) => {
            const isOpen = openIdx === i;
            return (
              <div key={i} style={{
                border: isOpen ? "1px solid rgba(196,30,42,0.4)" : "1px solid var(--border)",
                background: "var(--bg-card)",
                transition: "all 0.3s ease",
              }}>
                <div onClick={() => setOpenIdx(isOpen ? null : i)} style={{
                  padding: "18px 24px",
                  cursor: "pointer",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 16,
                }}>
                  <span style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontWeight: 600,
                    fontSize: 17,
                    color: "var(--text-primary)",
                  }}>{item.q}</span>
                  <span style={{
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 20,
                    color: "var(--text-secondary)",
                    transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 0.3s",
                    flexShrink: 0,
                  }}>&#9660;</span>
                </div>
                {isOpen && (
                  <div style={{
                    padding: "0 24px 22px",
                    fontFamily: "'Rajdhani', sans-serif",
                    fontSize: 16,
                    color: "var(--text-secondary)",
                    lineHeight: 1.7,
                    animation: "fadeIn 0.25s ease-out",
                  }}>{item.a}</div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <Footer />
    </>
  );
}

function TestingStandardsPage() {
  useRouteMeta("/testing-standards");
  const navigate = useNavigate();
  return (
    <>
      <PolicyShell kicker="QUALITY ASSURANCE" title="Testing Standards">
        <p>Every lot Tier One BioSystems releases is independently tested against a defined acceptance specification. Below is what we test, why we test it, and the methods used. The current Certificate of Analysis for each product is published on the <a href="/lab-results" onClick={(e) => { e.preventDefault(); navigate("/lab-results"); }} style={{ color: "var(--red-primary)", cursor: "pointer" }}>Lab Results</a> page.</p>

        <h2 style={policyHeadingStyle}>Appearance</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Visual.</strong> Lyophilized peptides are inspected for color, form, and visible particulates. Released lots are clean white-to-off-white powders unless otherwise noted (GHK-Cu, for example, is naturally blue).</p>

        <h2 style={policyHeadingStyle}>Purity (RP-HPLC)</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Reverse-phase High-Performance Liquid Chromatography.</strong> The gold-standard purity test for synthetic peptides. RP-HPLC separates a peptide from its synthesis byproducts and measures the proportion of target peptide. Tier One spec: <strong>≥ 99.0%</strong>.</p>

        <h2 style={policyHeadingStyle}>Mass Confirmation (ESI-MS / MALDI-TOF)</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Mass spectrometry.</strong> Confirms that the molecular weight of the synthesized peptide matches the theoretical molecular weight of the target sequence. This catches truncations, deletions, and modifications that purity alone might not flag.</p>

        <h2 style={policyHeadingStyle}>Amino Acid Analysis (AAA)</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Hydrolysis followed by quantitation.</strong> Verifies that the amino acid composition of the peptide matches the expected sequence. A second-line confirmation of identity.</p>

        <h2 style={policyHeadingStyle}>Peptide Content</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Nitrogen analysis.</strong> Measures how much of the lyophilized powder is actual peptide vs. trapped water, salts, and counter-ions. Tier One spec: <strong>≥ 80%</strong>. Higher peptide content means a more concentrated product per labeled mass.</p>

        <h2 style={policyHeadingStyle}>Labeled vs. Actual Peptide Content</h2>
        <p>We also publish the actual measured peptide content per vial alongside the labeled amount. Real-world lots are rarely exactly the labeled mass; we target slight overfill so researchers receive at least the labeled amount, never less.</p>

        <h2 style={policyHeadingStyle}>Water Content</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Karl Fischer titration.</strong> Excess water reduces stability and active peptide content. Tier One spec: <strong>≤ 8.0%</strong>.</p>

        <h2 style={policyHeadingStyle}>Bacterial Endotoxins</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Limulus Amebocyte Lysate (LAL).</strong> Detects bacterial-derived contaminants. Tier One spec: <strong>&lt; 5 EU/mg</strong> (well below USP injectable thresholds for human use, even though our products are not for human use).</p>

        <h2 style={policyHeadingStyle}>Residual Solvents</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Gas Chromatography Headspace (GC-HS).</strong> Confirms that residual synthesis solvents (TFA, acetonitrile, etc.) are within USP &lt;467&gt; limits.</p>

        <h2 style={policyHeadingStyle}>Acetate Content</h2>
        <p><strong style={{ color: "var(--text-primary)" }}>Method: Ion Chromatography.</strong> Many peptides are isolated as acetate salts. We measure the acetate fraction so that peptide content calculations remain accurate. Spec: <strong>≤ 15.0%</strong>.</p>

        <h2 style={policyHeadingStyle}>Lot Release</h2>
        <p>A lot is released for sale only when every test in the specification passes. Lots that fail any criterion are rejected and never sold. The COA shown on the Lab Results page reflects the current released lot for each product.</p>
      </PolicyShell>
      <Footer />
    </>
  );
}

function ResearchPage() {
  useRouteMeta("/research");
  const navigate = useNavigate();
  const isMobile = window.innerWidth < 700;
  const sorted = publishedArticles().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return (
    <>
      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "120px 24px 80px" }}>
        <div style={{ textAlign: "center", marginBottom: 48 }}>
          <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 600, letterSpacing: "0.2em", color: "var(--red-primary)", marginBottom: 10 }}>RESEARCH</div>
          <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: "clamp(24px, 5vw, 36px)", letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 14 }}>Peptide Research & Education</h1>
          <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, color: "var(--text-secondary)", maxWidth: 680, margin: "0 auto", lineHeight: 1.7 }}>Evidence-based reviews of peptide mechanisms, research applications, and the peer-reviewed literature behind the compounds in our catalog.</p>
        </div>

        {sorted.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 20px", fontFamily: "'Rajdhani', sans-serif", color: "var(--text-dim)" }}>No articles yet. Check back soon.</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(320px, 1fr))", gap: 20 }}>
            {sorted.map(article => (
              <a key={article.slug} href={`/research/${article.slug}`} onClick={(e) => { e.preventDefault(); navigate(`/research/${article.slug}`); }} style={{ display: "block", textDecoration: "none", color: "inherit" }}>
                <article style={{ border: "1px solid var(--border)", background: "var(--bg-card)", overflow: "hidden", transition: "all 0.2s", height: "100%", display: "flex", flexDirection: "column" }} onMouseEnter={e => e.currentTarget.style.borderColor = "rgba(196,30,42,0.4)"} onMouseLeave={e => e.currentTarget.style.borderColor = "var(--border)"}>
                  {article.heroImage && (
                    <div style={{ height: 180, background: "#000", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <img
                        src={article.heroImage}
                        alt={article.title}
                        width={PRODUCT_IMAGE_WIDTH}
                        height={PRODUCT_IMAGE_HEIGHT}
                        loading="lazy"
                        decoding="async"
                        style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                      />
                    </div>
                  )}
                  <div style={{ padding: "20px 22px", flex: 1, display: "flex", flexDirection: "column" }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                      {(article.tags || []).slice(0, 3).map(tag => (
                        <span key={tag} style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 9, fontWeight: 700, letterSpacing: "0.12em", padding: "3px 8px", border: "1px solid rgba(196,30,42,0.3)", color: "var(--red-primary)", textTransform: "uppercase" }}>{tag}</span>
                      ))}
                    </div>
                    <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: "0.02em", lineHeight: 1.25, marginBottom: 10, color: "var(--text-primary)" }}>{article.title}</h2>
                    <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, fontWeight: 500, color: "var(--text-secondary)", lineHeight: 1.65, marginBottom: 16, flex: 1 }}>{article.excerpt}</p>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)", paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                      <span>{formatArticleDate(article.date)}</span>
                      <span>{article.readingTimeMinutes} min read</span>
                    </div>
                  </div>
                </article>
              </a>
            ))}
          </div>
        )}
      </div>
      <Footer />
    </>
  );
}

function ArticlePage() {
  const { slug } = useParams();
  const article = getArticleBySlug(slug);
  const navigate = useNavigate();
  // articleMeta() is the same helper the prerenderer uses, so the served HTML
  // and the hydrated page always agree on this article's title.
  const meta = article ? articleMeta(article) : null;
  usePageMeta(
    meta ? meta.title : "Article Not Found",
    meta ? meta.description : "",
    { image: meta?.image, imageAlt: meta?.imageAlt, type: "article", noindex: true }
  );
  // Same graph the prerenderer bakes into this page's HTML, plus the breadcrumb
  // trail that was missing before.
  useEffect(() => {
    if (!article) return undefined;
    return applyRouteJsonLd(articleGraph(article));
  }, [article]);
  if (!article) return <NotFoundPage />;
  const isMobile = window.innerWidth < 700;
  const related = (article.relatedProductIds || []).map(id => PRODUCTS.find(p => p.id === id)).filter(Boolean);
  return (
    <>
      <article style={{ maxWidth: 760, margin: "0 auto", padding: "110px 24px 80px" }}>
        <div style={{ marginBottom: 24, fontFamily: "'Rajdhani', sans-serif", fontSize: 13 }}>
          <a href="/research" onClick={(e) => { e.preventDefault(); navigate("/research"); }} style={{ color: "var(--red-primary)", textDecoration: "none" }}>← All research articles</a>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          {(article.tags || []).map(tag => (
            <span key={tag} style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, fontWeight: 700, letterSpacing: "0.15em", padding: "4px 10px", border: "1px solid rgba(196,30,42,0.3)", color: "var(--red-primary)", textTransform: "uppercase" }}>{tag}</span>
          ))}
        </div>

        <h1 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: "clamp(26px, 5vw, 38px)", letterSpacing: "0.02em", lineHeight: 1.15, marginBottom: 16, color: "var(--text-primary)" }}>{article.title}</h1>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)", marginBottom: 32, paddingBottom: 24, borderBottom: "1px solid var(--border)" }}>
          <span>{article.author || "Tier One Research Team"}</span>
          <span>·</span>
          <span>{formatArticleDate(article.date)}</span>
          <span>·</span>
          <span>{article.readingTimeMinutes} min read</span>
        </div>

        {article.heroImage && (
          <div style={{ height: isMobile ? 240 : 320, background: "#000", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 36, border: "1px solid var(--border)" }}>
            <img
              src={article.heroImage}
              alt={article.title}
              width={PRODUCT_IMAGE_WIDTH}
              height={PRODUCT_IMAGE_HEIGHT}
              decoding="async"
              style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", padding: 16 }}
            />
          </div>
        )}

        <div className="article-body" style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, lineHeight: 1.8, color: "var(--text-secondary)" }}>
          <Suspense fallback={<p style={{ color: "var(--text-dim)" }}>Loading article…</p>}>
            <ArticleBody slug={article.slug} />
          </Suspense>
        </div>

        {citableReferences(article.references).length > 0 && (
          <div style={{ marginTop: 48, paddingTop: 32, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.18em", color: "var(--red-primary)", textTransform: "uppercase", marginBottom: 6 }}>Peer-reviewed research</div>
            <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 22, letterSpacing: "0.02em", color: "var(--text-primary)", marginBottom: 18 }}>References</h2>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
              {citableReferences(article.references).map((ref, i) => (
                <a key={i} href={ref.url} target="_blank" rel="noopener noreferrer" style={{ display: "block", padding: "16px 18px", border: "1px solid var(--border)", background: "rgba(17,17,17,0.5)", textDecoration: "none", transition: "all 0.2s" }} onMouseEnter={e => { e.currentTarget.style.borderColor = "rgba(196,30,42,0.4)"; e.currentTarget.style.background = "rgba(196,30,42,0.04)"; }} onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.background = "rgba(17,17,17,0.5)"; }}>
                  <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "var(--red-primary)", marginBottom: 8, textTransform: "uppercase" }}>{ref.journal}</div>
                  <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, fontWeight: 600, color: "var(--text-primary)", lineHeight: 1.35, marginBottom: 8 }}>{ref.title}</div>
                  <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)", marginBottom: ref.authors ? 6 : 10 }}>{ref.year ? `${ref.year} · ` : ""}{ref.identifier}</div>
                  {ref.authors && <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, fontStyle: "italic", color: "var(--text-secondary)", marginBottom: 10 }}>{ref.authors}</div>}
                  <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, fontWeight: 600, color: "var(--red-primary)" }}>View Source ↗</div>
                </a>
              ))}
            </div>
          </div>
        )}

        {related.length > 0 && (
          <div style={{ marginTop: 48, paddingTop: 32, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 700, letterSpacing: "0.18em", color: "var(--red-primary)", textTransform: "uppercase", marginBottom: 6 }}>From our catalog</div>
            <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 22, letterSpacing: "0.02em", color: "var(--text-primary)", marginBottom: 18 }}>Related Products</h2>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(220px, 1fr))", gap: 16 }}>
              {related.map(p => (
                <a key={p.id} href={`/product/${p.id}`} onClick={(e) => { e.preventDefault(); navigate(`/product/${p.id}`); }} style={{ display: "block", textDecoration: "none", border: "1px solid var(--border)", background: "var(--bg-card)", padding: 16, transition: "all 0.2s" }} onMouseEnter={e => e.currentTarget.style.borderColor = "rgba(196,30,42,0.4)"} onMouseLeave={e => e.currentTarget.style.borderColor = "var(--border)"}>
                  <div style={{ height: 110, display: "flex", alignItems: "center", justifyContent: "center", background: "#000", marginBottom: 12 }}>
                    <img
                      src={p.image}
                      alt={productImageAlt(p)}
                      width={PRODUCT_IMAGE_WIDTH}
                      height={PRODUCT_IMAGE_HEIGHT}
                      loading="lazy"
                      decoding="async"
                      style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", padding: 6 }}
                    />
                  </div>
                  <div style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 700, fontSize: 14, color: "var(--text-primary)", marginBottom: 4 }}>{p.name}</div>
                  <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-secondary)", marginBottom: 10 }}>{p.dose}</div>
                  <div style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 16, color: "var(--text-primary)" }}>${p.price}<span style={{ fontFamily: "'Rajdhani', sans-serif", fontWeight: 500, fontSize: 13, color: "var(--text-dim)" }}> /vial</span></div>
                </a>
              ))}
            </div>
          </div>
        )}

        <div style={{ marginTop: 48, padding: "20px 22px", border: "1px solid rgba(196,30,42,0.15)", background: "rgba(196,30,42,0.03)" }}>
          <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 12, fontWeight: 700, letterSpacing: "0.15em", color: "var(--red-primary)", marginBottom: 6, textTransform: "uppercase" }}>Research Use Only</div>
          <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 15, color: "var(--text-secondary)", lineHeight: 1.6 }}>This content is for educational and research purposes. Tier One BioSystems products are sold for laboratory research use only. Not for human consumption. Not a drug, food, or cosmetic.</div>
        </div>
      </article>
      <Footer />
    </>
  );
}

function formatArticleDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  } catch { return iso; }
}

function AgeGate({ onConfirm }) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="age-verification-title" style={{
      position: "fixed",
      inset: 0,
      zIndex: 9999,
      background: "rgba(0,0,0,0.68)",
      backdropFilter: "blur(7px)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 16,
    }}>
      <div style={{
        maxWidth: 460,
        width: "100%",
        maxHeight: "calc(100vh - 32px)",
        overflowY: "auto",
        background: "rgba(17,19,22,0.98)",
        border: "1px solid rgba(217,54,66,0.38)",
        boxShadow: "0 28px 80px rgba(0,0,0,0.62)",
        padding: "30px 30px 28px",
        textAlign: "center",
        animation: "fadeIn 0.4s ease-out",
      }}>
        {/* Logo */}
        <img
          src="/logo_transparent.png"
          alt="Tier One BioSystems"
          style={{
            height: 90,
            width: "auto",
            marginBottom: 16,
          }}
        />

        {/* Divider */}
        <div style={{
          height: 1,
          background: "linear-gradient(to right, transparent, rgba(196,30,42,0.3), transparent)",
          marginBottom: 20,
        }} />

        {/* Age verification */}
        <h2 id="age-verification-title" style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 20,
          letterSpacing: "0.05em",
          marginBottom: 10,
          color: "var(--text-primary)",
        }}>AGE VERIFICATION</h2>

        <p style={{
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 17,
          fontWeight: 500,
          color: "var(--text-secondary)",
          lineHeight: 1.55,
          marginBottom: 18,
        }}>
          You must be <span style={{ color: "var(--red-primary)", fontWeight: 700 }}>18 years or older</span> to
          access this website.
        </p>

        {/* Disclaimer box */}
        <div style={{
          padding: "14px 16px",
          border: "1px solid rgba(217,54,66,0.2)",
          background: "rgba(217,54,66,0.045)",
          marginBottom: 22,
          textAlign: "left",
        }}>
          <div style={{
            fontFamily: "'Orbitron', sans-serif",
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.1em",
            color: "var(--red-primary)",
            marginBottom: 8,
          }}>RESEARCH USE ONLY</div>
          <p style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 14,
            fontWeight: 500,
            color: "var(--text-secondary)",
            lineHeight: 1.55,
            margin: 0,
          }}>
            All products sold on this website are intended strictly for laboratory and
            research purposes only. They are not intended for human consumption and are
            not to be used as drugs, food, or cosmetics. By entering this site, you
            acknowledge that you are a qualified researcher or laboratory professional
            and agree to handle all products in accordance with applicable regulations
            and safety protocols.
          </p>
        </div>

        {/* Buttons */}
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          <button
            onClick={() => onConfirm(true)}
            style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: "0.15em",
              padding: "12px 20px",
              background: "var(--red-primary)",
              border: "1px solid var(--red-primary)",
              color: "#fff",
              cursor: "pointer",
              textTransform: "uppercase",
              transition: "all 0.2s",
              flex: 1,
              minWidth: 160,
            }}
            onMouseEnter={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          >I AM 18 OR OLDER</button>
          <button
            onClick={() => onConfirm(false)}
            style={{
              fontFamily: "'Orbitron', sans-serif",
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: "0.15em",
              padding: "12px 20px",
              background: "transparent",
              border: "1px solid var(--border)",
              color: "var(--text-secondary)",
              cursor: "pointer",
              textTransform: "uppercase",
              transition: "all 0.2s",
              flex: 1,
              minWidth: 160,
            }}
          >I AM UNDER 18</button>
        </div>
      </div>
    </div>
  );
}

// ─── Main App ────────────────────────────────────────────────────────────────

// ─── Routed Page Components ───────────────────────────────────────────────────
const FEATURED_IDS = ["glp3rt-10", "tesamorelin", "bpc157-10", "tb500", "klow", "motsc"];

function HomePage({ onAddToCart, onSelectProduct, ageVerified }) {
  const navigate = useNavigate();
  const { isLoggedIn, loading } = useAuth();
  const featuredProducts = FEATURED_IDS.map(id => PRODUCTS.find(p => p.id === id)).filter(Boolean);
  useRouteMeta("/");
  useScrollReveal(isLoggedIn && !loading);
  return (<>
    <Hero statsActive={ageVerified} />

    {/* Featured Products */}
    {isLoggedIn && !loading ? <section className="scroll-reveal" style={{ maxWidth: 1400, margin: "0 auto", padding: "44px 24px 60px" }}>
      <div style={{ textAlign: "center", marginBottom: 40 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>BEST SELLERS</div>
        <h2 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 28,
          letterSpacing: "0.05em",
        }}>FEATURED COMPOUNDS</h2>
      </div>

      <div className="featured-grid" style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(min(260px, 45%), 1fr))",
        gap: 20,
      }}>
        {featuredProducts.map((product, i) => (
          <ProductCard
            key={product.id}
            product={product}
            index={i}
            onClick={() => onSelectProduct(product)}
            onAddToCart={onAddToCart}
          />
        ))}
      </div>

      <div style={{ textAlign: "center", marginTop: 48 }}>
        <button onClick={() => navigate("/products")} style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 13,
          fontWeight: 700,
          letterSpacing: "0.15em",
          padding: "16px 48px",
          background: "transparent",
          border: "1px solid var(--red-primary)",
          color: "var(--red-primary)",
          cursor: "pointer",
          textTransform: "uppercase",
          transition: "all 0.2s",
        }}
          onMouseEnter={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          onMouseLeave={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
        >VIEW ALL PRODUCTS</button>
      </div>
    </section> : <CatalogLoginPrompt />}

    <Footer />
  </>);
};

function CatalogLoginPrompt() {
  return (
    <section style={{ maxWidth: 760, margin: "0 auto", padding: "60px 24px", textAlign: "center" }}>
      <h2 style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 24 }}>SIGN IN TO VIEW PRODUCTS</h2>
      <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, lineHeight: 1.6, color: "var(--text-secondary)", margin: "20px 0 28px" }}>
        Our catalog and laboratory resources are available to account holders. Products are for laboratory research use only, not for human or animal consumption.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16 }}>
        <Link to={loginUrl("/products")} style={{ background: "var(--red-primary)", color: "#fff", padding: "16px 28px", textDecoration: "none", fontFamily: "'Orbitron', sans-serif", fontSize: 13 }}>SIGN IN</Link>
        <Link to="/signup?redirect=%2Fproducts" style={{ border: "1px solid var(--red-primary)", color: "var(--red-primary)", padding: "16px 28px", textDecoration: "none", fontFamily: "'Orbitron', sans-serif", fontSize: 13 }}>CREATE ACCOUNT</Link>
      </div>
    </section>
  );
}

function LoginLoading() {
  useRouteMeta("/login");
  return <div role="status" style={{ padding: "140px 24px", textAlign: "center" }}>Checking your sign-in…</div>;
}

function RequireLogin() {
  const { isLoggedIn, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoginLoading />;
  if (!isLoggedIn) return <Navigate to={loginUrl(`${location.pathname}${location.search}${location.hash}`)} replace />;
  return <Outlet />;
}

// Full Products Page
function ProductsPage({ searchQuery, setSearchQuery, onAddToCart, onSelectProduct }) {
  const filtered = PRODUCTS.filter(p => searchQuery === "" || p.name.toLowerCase().includes(searchQuery.toLowerCase()));
  useRouteMeta("/products");
  useScrollReveal();
  return (<>
    <section style={{ maxWidth: 1400, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{ textAlign: "center", marginBottom: 40 }}>
        <div style={{
          fontFamily: "'Orbitron', sans-serif",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.2em",
          color: "var(--red-primary)",
          marginBottom: 10,
        }}>CATALOG</div>
        <h2 style={{
          fontFamily: "'Orbitron', sans-serif",
          fontWeight: 800,
          fontSize: 28,
          letterSpacing: "0.05em",
        }}>ALL RESEARCH COMPOUNDS</h2>
      </div>

      {/* Search bar */}
      <div style={{
        display: "flex",
        justifyContent: "center",
        marginBottom: 32,
      }}>
        <input
          type="text"
          placeholder="Search compounds..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{
            width: "100%",
            maxWidth: 400,
            padding: "10px 18px",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 14,
            fontWeight: 500,
            background: "var(--bg-card)",
            border: "1px solid var(--border)",
            color: "var(--text-primary)",
            outline: "none",
            letterSpacing: "0.05em",
            transition: "border-color 0.2s",
          }}
          onFocus={e => e.target.style.borderColor = "rgba(196,30,42,0.4)"}
          onBlur={e => e.target.style.borderColor = "var(--border)"}
        />
      </div>

      {/* Product grid */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(min(260px, 45%), 1fr))",
        gap: 20,
      }}>
        {filtered.map((product, i) => (
          <ProductCard
            key={product.id}
            product={product}
            index={i}
            onClick={() => onSelectProduct(product)}
            onAddToCart={onAddToCart}
          />
        ))}
      </div>

      {filtered.length === 0 && (
        <div style={{
          textAlign: "center",
          padding: "60px 20px",
          fontFamily: "'Rajdhani', sans-serif",
          fontSize: 16,
          color: "var(--text-dim)",
        }}>No compounds found matching your search.</div>
      )}
    </section>
    <Footer />
  </>);
};

// Individual Product Page
function ProductPage({ onAddToCart }) {
  const availability = useProductAvailability();
  const navigate = useNavigate();
  const { id } = useParams();
  const product = PRODUCTS.find(p => p.id === id);
  const stock = availability?.find(entry => entry.id === id);
  const onBackorder = stock?.available === 0;
  // productMeta() is the same helper the prerenderer uses.
  const meta = product ? productMeta(product) : null;
  usePageMeta(
    meta ? meta.title : "Product Not Found",
    meta ? meta.description : "",
    {
      image: meta?.image,
      imageAlt: meta?.imageAlt,
      imageWidth: meta?.imageWidth,
      imageHeight: meta?.imageHeight,
      noindex: true,
    }
  );
  // Product schema for crawlers that DO run JavaScript. The prerendered HTML
  // already carries the identical graph (both come from productGraph), so this
  // replaces rather than duplicates it. Declared before the early return below
  // — every hook in this file must run before any `if (...) return`.
  useEffect(() => {
    if (!product) return undefined;
    return applyRouteJsonLd(productGraph(product));
  }, [product]);
  const isMobile = window.innerWidth < 700;
  if (!product) return <NotFoundPage />;
  return (<>
    <section style={{ maxWidth: 1000, margin: "0 auto", padding: "120px 24px 80px" }}>
      <div style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
        gap: 0,
        border: "1px solid var(--border)",
        background: "var(--bg-card)",
        marginBottom: 32,
      }}>
        {/* Image */}
        <div style={{
          background: "#080808",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          maxHeight: isMobile ? 300 : 450,
        }}>
          <img
            src={product.image}
            alt={productImageAlt(product)}
            width={PRODUCT_IMAGE_WIDTH}
            height={PRODUCT_IMAGE_HEIGHT}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            padding: isMobile ? 10 : 20,
          }} />
        </div>

        {/* Info */}
        <div style={{ padding: isMobile ? "20px 18px" : "40px 36px", display: "flex", flexDirection: "column" }}>
          <h1 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: isMobile ? 24 : 32,
            letterSpacing: "0.03em",
            lineHeight: 1.1,
            marginBottom: 4,
          }}>{product.name}</h1>

          <div style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 18,
            fontWeight: 500,
            color: "var(--text-secondary)",
            marginBottom: 24,
          }}>{product.dose}</div>

          {onBackorder && (
            <div role="status" style={{ padding: "14px 18px", marginBottom: 20, border: "1px solid rgba(251,191,36,0.4)", background: "rgba(251,191,36,0.06)", fontFamily: "'Rajdhani', sans-serif" }}>
              <strong style={{ color: "#fbbf24", fontSize: 20 }}>On Backorder</strong>
              <div style={{ color: "var(--text-primary)", fontSize: 17, marginTop: 4 }}>Estimated ship date: {formatShipDate(stock.estimatedShipDate)}</div>
              <div style={{ color: "var(--text-secondary)", fontSize: 15, marginTop: 4 }}>Order now. Your order will ship together when stock arrives.</div>
            </div>
          )}

          {/* Price block */}
          <div style={{
            padding: "16px 20px",
            border: "1px solid var(--border)",
            background: "rgba(196,30,42,0.03)",
            marginBottom: 24,
          }}>
            {isSaleActive() ? (<>
              <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 10, letterSpacing: "0.18em", fontWeight: 700, color: "var(--red-primary)", marginBottom: 6, textTransform: "uppercase" }}>{SITEWIDE_SALE.headline}</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 6, flexWrap: "wrap" }}>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 28, color: "var(--text-primary)" }}>${applySale(product.price)}</span>
                <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, color: "var(--text-secondary)" }}>/vial</span>
                <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--text-dim)", textDecoration: "line-through" }}>${product.price}</span>
              </div>
              <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, color: "var(--red-primary)", fontWeight: 700 }}>5+ Vials: ${applySale(product.bulk)} each <span style={{ color: "var(--text-dim)", fontWeight: 400, textDecoration: "line-through", fontSize: 15, marginLeft: 8 }}>${product.bulk}</span></div>
            </>) : (<>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 6 }}>
                <span style={{ fontFamily: "'Orbitron', sans-serif", fontWeight: 800, fontSize: 28 }}>${product.price}</span>
                <span style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, color: "var(--text-secondary)" }}>/vial</span>
              </div>
              <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 18, color: "var(--red-primary)", fontWeight: 700 }}>5+ Vials: ${product.bulk} each</div>
            </>)}
            <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 13, color: "var(--text-dim)", marginTop: 4 }}>10+ extra 5% off · 25+ extra 10% off</div>
          </div>

          <button onClick={() => onAddToCart(product)} style={{
            width: "100%",
            padding: "14px 0",
            background: "var(--red-primary)",
            border: "1px solid var(--red-primary)",
            color: "#fff",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 13,
            letterSpacing: "0.2em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
            marginBottom: 20,
          }}
            onMouseEnter={e => { e.target.style.background = "transparent"; e.target.style.color = "var(--red-primary)"; }}
            onMouseLeave={e => { e.target.style.background = "var(--red-primary)"; e.target.style.color = "#fff"; }}
          >{onBackorder ? "BACKORDER NOW" : "ADD TO CART"}</button>

          {/* Trust bar */}
          <div style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 20,
          }}>
            {[
              ...(product.lotTested === false ? [] : [{ label: "LOT-TESTED", color: "#22c55e" }]),
              { label: "SHIPS FROM US", color: "var(--red-primary)" },
              { label: "FREE OVER $200", color: "#22c55e" },
            ].map((b, i) => (
              <span key={i} style={{
                fontFamily: "'Orbitron', sans-serif",
                fontSize: 9,
                fontWeight: 700,
                letterSpacing: "0.1em",
                padding: "5px 10px",
                border: `1px solid ${b.color === "#22c55e" ? "rgba(34,197,94,0.3)" : "rgba(196,30,42,0.4)"}`,
                background: b.color === "#22c55e" ? "rgba(34,197,94,0.05)" : "rgba(196,30,42,0.05)",
                color: b.color,
              }}>{b.label}</span>
            ))}
          </div>

          {/* Quick specs */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            {[
              { label: product.composition ? "COMPOSITION" : "PURITY", value: product.composition || product.purity },
              { label: "FORM", value: product.form || "Lyophilized" },
            ].map((spec, i) => (
              <div key={i} style={{ padding: "10px 14px", border: "1px solid var(--border)" }}>
                <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 11, fontWeight: 600, letterSpacing: "0.1em", color: "var(--text-secondary)", marginBottom: 4 }}>{spec.label}</div>
                <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{spec.value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Research info */}
      <div style={{ border: "1px solid var(--border)", background: "var(--bg-card)", padding: isMobile ? "24px 18px" : "36px 40px", marginBottom: 24 }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 12, fontWeight: 700, letterSpacing: "0.15em", color: "var(--red-primary)", marginBottom: 16 }}>RESEARCH PROFILE</div>
        <p style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 17, fontWeight: 400, color: "var(--text-secondary)", lineHeight: 1.8, marginBottom: 28 }}>{product.research}</p>

        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 16 }}>
          {[
            { label: "SEQUENCE / COMPOSITION", value: product.sequence },
            { label: "STORAGE CONDITIONS", value: product.storage },
          ].map((item, i) => (
            <div key={i} style={{ padding: "16px 20px", border: "1px solid var(--border)", background: "rgba(17,17,17,0.5)" }}>
              <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 12, fontWeight: 600, letterSpacing: "0.1em", color: "var(--text-secondary)", marginBottom: 8 }}>{item.label}</div>
              <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, fontWeight: 500, color: "var(--text-secondary)", lineHeight: 1.6 }}>{item.value}</div>
            </div>
          ))}
        </div>

        {/* View COA button */}
        {getLabResults(product.name, product.dose) && (
          <button onClick={() => navigate(`/lab-results?product=${encodeURIComponent(product.name)}&dose=${encodeURIComponent(product.dose)}`)} style={{
            marginTop: 28,
            width: "100%",
            padding: "12px 0",
            background: "transparent",
            border: "1px solid rgba(34,197,94,0.3)",
            color: "#22c55e",
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
            cursor: "pointer",
            transition: "all 0.2s",
          }}
            onMouseEnter={e => { e.target.style.background = "rgba(34,197,94,0.1)"; }}
            onMouseLeave={e => { e.target.style.background = "transparent"; }}
          >VIEW CERTIFICATE OF ANALYSIS</button>
        )}

        {/* Say why there is no report here, rather than leaving a silent gap
            where every other product shows one. */}
        {isLabResultWithheld(product.name, product.dose) && (
          <div style={{
            marginTop: 28,
            padding: "14px 16px",
            border: "1px solid rgba(196,30,42,0.25)",
            background: "rgba(196,30,42,0.04)",
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 15,
            color: "var(--text-secondary)",
            lineHeight: 1.6,
          }}>
            The analytical summary on file for this compound records a different vial quantity
            than this listing, so we are withholding it until the original report has been
            re-checked. Request the signed report for a specific lot at{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: "var(--red-primary)" }}>{CONTACT_EMAIL}</a>.
          </div>
        )}
      </div>

      {/* Molecular Profile */}
      {getMolecularProfile(product.name) && (
        <div style={{ marginBottom: 24 }}>
          <MolecularProfile product={product} />
        </div>
      )}

      {/* Product citations stay reversible but are intentionally not public. */}
      {PRODUCT_REFERENCES_ENABLED && getReferences(product.name) && (
        <div style={{
          border: "1px solid var(--border)",
          background: "var(--bg-card)",
          padding: isMobile ? "24px 18px" : "32px 36px",
          marginBottom: 24,
        }}>
          <SourcesReferences product={product} />
        </div>
      )}

      {/* Disclaimer */}
      <div style={{ padding: "14px 18px", border: "1px solid rgba(196,30,42,0.15)", background: "rgba(196,30,42,0.03)" }}>
        <div style={{ fontFamily: "'Orbitron', sans-serif", fontSize: 13, fontWeight: 700, letterSpacing: "0.1em", color: "var(--red-primary)", marginBottom: 6 }}>RESEARCH USE ONLY</div>
        <div style={{ fontFamily: "'Rajdhani', sans-serif", fontSize: 16, color: "var(--text-secondary)", lineHeight: 1.6 }}>
          This product is intended for laboratory research use only. Not for human consumption. Not a drug, food, or cosmetic. Handle with appropriate laboratory safety protocols.
        </div>
      </div>
    </section>
    <Footer />
  </>);
};

const ORDER_APP_BUTTON = { padding: "10px 14px", minHeight: 44, background: "transparent", border: "1px solid var(--border)", color: "var(--text-primary)", cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" };

function OrderAppHeader() {
  const { isLoggedIn, user } = useAuth();
  const { pathname } = useLocation();
  const connection = useSyncExternalStore(subscribeOrderApp, getOrderAppState);
  const staff = hasOrderManagerRole(user) && pathname.startsWith("/admin/");
  return <header className="ops-header">
    <div className="ops-bar">
      <Link to="/admin/orders" aria-label="Tier One Orders" className="ops-brand">
        <img src="/logo-wide.png" alt="Tier One BioSystems" width="600" height="242" />
      </Link>
      {staff && <div className="ops-nav-wrap" inert={connection.needsRefresh || undefined}><AdminOperationsNav /></div>}
      <OrderAppTools />
      <Link className="ops-account" to={isLoggedIn ? "/account" : "/"} aria-label={isLoggedIn ? "Account" : "Website"}>
        <OrderIcon name="account" size={20} /><span>{isLoggedIn ? "Account" : "Website"}</span>
      </Link>
    </div>
  </header>;
}

function OrderAppTools() {
  const app = useSyncExternalStore(subscribeOrderApp, getOrderAppState);
  const { user, session } = useAuth();
  const staff = session?.access_token && hasOrderManagerRole(user);
  const [showHelp, setShowHelp] = useState(false);
  return <aside aria-label="Order app" className="ops-tools">
      <div className="ops-actions">
        {staff && app.installed && app.online && !app.needsRefresh && !app.updateAvailable && (
          window.Notification && navigator.serviceWorker
            ? <OrderAlerts key={user.id} token={session.access_token} buttonStyle={ORDER_APP_BUTTON} />
            : <small>On iPhone, order alerts require iOS 16.4 or later and the Home Screen app.</small>
        )}
        {staff && app.newOrder && !app.needsRefresh && <a href="/admin/orders" style={ORDER_APP_BUTTON}>View new orders</a>}
        {app.online && app.needsRefresh && <button type="button" style={ORDER_APP_BUTTON} onClick={() => window.location.reload()}>Reload current data</button>}
        {app.updateAvailable && !app.needsRefresh && <button type="button" style={ORDER_APP_BUTTON} onClick={loadOrderAppUpdate}>Update app</button>}
        {!app.installed && <button type="button" style={ORDER_APP_BUTTON} aria-expanded={app.canInstall ? undefined : showHelp} onClick={app.canInstall ? installOrderApp : () => setShowHelp(value => !value)}>Install app</button>}
      </div>
    <div className="ops-feedback">
    {app.online && app.needsRefresh && <p role="status">Connection restored · Reload before making changes</p>}
    {!app.online && <p role="alert" style={{ marginTop: 12, padding: 14, border: "1px solid #735c26", color: "#fbbf24" }}>Offline · Order actions are paused. Reconnect, then reload to see current orders and stock. No offline changes are queued. If a connection dropped while saving, check the order after reloading before trying again.</p>}
    {app.updateAvailable && <p style={{ color: "var(--text-dim)", marginTop: 10 }}>An update is ready. Finish any open work before updating.</p>}
    {showHelp && !app.installed && <div style={{ padding: 16, marginTop: 12, border: "1px solid var(--border)", background: "var(--bg-card)", lineHeight: 1.7 }}>
      <strong style={{ color: "var(--text-primary)" }}>Install Tier One Orders</strong>
      <p style={{ color: "var(--text-secondary)" }}>iPhone or iPad: open this page in Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if offered, then tap Add.</p>
      <p style={{ color: "var(--text-secondary)" }}>Android: open this page in Chrome, tap the menu (⋮), then Install app or Add to Home screen.</p>
      <p style={{ color: "var(--text-secondary)" }}>Computer: use Chrome or Edge’s install icon in the address bar, or Safari’s File → Add to Dock.</p>
      <p style={{ color: "var(--text-dim)", marginTop: 8 }}>Open the new T1 Orders icon and sign in with your staff account. A live connection is required.</p>
    </div>}
    {app.error && <p role="status" style={{ color: "var(--text-secondary)", marginTop: 10 }}>{app.error}</p>}
    </div>
  </aside>;
}

export default function App() {
  const { isLoggedIn, loading: authLoading } = useAuth();
  const [ageVerified, setAgeVerified] = useState(() => {
    try { return sessionStorage.getItem("ageVerified") === "true"; }
    catch { return false; }
  });
  const [ageDenied, setAgeDenied] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProduct, setSelectedProduct] = useState(null);
  const navigate = useNavigate();
  // Everything in localStorage is customer-editable, so the stored cart is
  // treated as untrusted input and every line is rebuilt from the catalog.
  const [cart, setCart] = useState(() => readStoredCart(localStorage));
  useEffect(() => {
    try { localStorage.setItem("t1b-cart", JSON.stringify(cart)); }
    catch { /* Storage can be full or blocked; the in-memory cart still works. */ }
  }, [cart]);
  const [cartPopupVisible, setCartPopupVisible] = useState(false);
  const cartPopupTimer = useRef(null);
  const location = useLocation();
  const orderApp = isOrderAppLocation(location);
  const appConnection = useSyncExternalStore(subscribeOrderApp, getOrderAppState);
  useEffect(() => {
    syncOrderAppMetadata(location);
  }, [location]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [location.pathname]);
  useEffect(() => () => { if (cartPopupTimer.current) clearTimeout(cartPopupTimer.current); }, []);

  // A dead confirmation link (expired or already used) still redirects here, to
  // the Site URL, with the reason in the URL fragment. Without this the customer
  // just lands on the homepage looking successful, then can't log in and has no
  // idea why. Catch it, clear the fragment, and hand it to the login page.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash || !hash.includes("error")) return;
    const params = new URLSearchParams(hash.replace(/^#/, ""));
    const code = params.get("error_code") || params.get("error");
    if (!code) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    navigate(`/login?auth_error=${encodeURIComponent(code)}`, { replace: true });
  }, [navigate]);

  function addToCart(product) {
    if (authLoading || !isLoggedIn) {
      navigate(loginUrl(`/product/${product.id}`));
      return;
    }
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      if (existing) {
        return prev.map(item => item.id === product.id ? { ...item, qty: clampQuantity(item.qty + 1) } : item);
      }
      return [...prev, { ...product, qty: 1 }];
    });
    setCartPopupVisible(true);
    if (cartPopupTimer.current) clearTimeout(cartPopupTimer.current);
    cartPopupTimer.current = setTimeout(() => setCartPopupVisible(false), 4000);
  }

  // The global "every product on every page" JSON-LD that used to live here has
  // been removed. It put all 27 Product entities on the cart, the login page and
  // every article — structured data is supposed to describe the page it is on,
  // and describing 27 products on a page showing none of them describes nothing.
  // Product schema is now emitted per product page (see ProductPage), and baked
  // into the prerendered HTML so it does not depend on JavaScript running.

  // Age denied screen
  if (ageDenied) {
    return (
      <div style={{
        minHeight: "100vh",
        background: "var(--bg-primary)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        textAlign: "center",
      }}>
        <div>
          <h2 style={{
            fontFamily: "'Orbitron', sans-serif",
            fontWeight: 800,
            fontSize: 24,
            marginBottom: 16,
            color: "var(--red-primary)",
          }}>ACCESS DENIED</h2>
          <p style={{
            fontFamily: "'Rajdhani', sans-serif",
            fontSize: 17,
            color: "var(--text-secondary)",
            lineHeight: 1.7,
          }}>You must be 18 years or older to access this website.</p>
        </div>
      </div>
    );
  }

  // The age gate is an overlay ON TOP of the site, not a replacement for it.
  //
  // It used to `return <AgeGate />` instead of the app, which meant the page
  // contained nothing but the gate until someone clicked a button. Crawlers do
  // not click buttons, so every URL on the site rendered as a single modal with
  // no content, no headings and no links — the gate was quietly acting as a
  // sitewide noindex.
  //
  // Rendering the site underneath and covering it with a modal keeps the
  // verification step intact for people while leaving the page itself readable.
  // `inert` blocks interaction and removes the content beneath from the tab
  // order, so the gate is not bypassable by keyboard while it is up.
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-primary)" }}>
      {!ageVerified && (
        <AgeGate onConfirm={(isOldEnough) => {
          if (isOldEnough) {
            try { sessionStorage.setItem("ageVerified", "true"); }
            catch { /* Session storage can be blocked; the gate simply reappears. */ }
            setAgeVerified(true);
          } else {
            setAgeDenied(true);
          }
        }} />
      )}
      <div inert={!ageVerified ? true : undefined}>
      {orderApp ? <OrderAppHeader /> : <Header cartCount={cart.reduce((sum, i) => sum + i.qty, 0)} />}
      {isLoggedIn && !authLoading && <CartPopup cart={cart} visible={cartPopupVisible} onClose={() => setCartPopupVisible(false)} />}
      {isLoggedIn && !authLoading && selectedProduct && (
        <ProductQuickView
          product={selectedProduct}
          onClose={() => setSelectedProduct(null)}
          onAddToCart={addToCart}
          onViewDetails={(product) => navigate(`/product/${product.id}`)}
        />
      )}
      <div className={orderApp ? "order-app" : undefined}>
      <div className={orderApp ? "order-app-content" : undefined} inert={orderApp && (!appConnection.online || appConnection.needsRefresh) ? true : undefined}>
      <Routes>
        <Route path="/" element={<HomePage onAddToCart={addToCart} onSelectProduct={setSelectedProduct} ageVerified={ageVerified} />} />
        <Route element={<RequireLogin />}>
        <Route path="/products" element={<ProductsPage searchQuery={searchQuery} setSearchQuery={setSearchQuery} onAddToCart={addToCart} onSelectProduct={setSelectedProduct} />} />
        <Route path="/product/:id" element={<ProductPage onAddToCart={addToCart} />} />
        {RESEARCH_LIBRARY_ENABLED && <Route path="/research" element={<ResearchPage />} />}
        {RESEARCH_LIBRARY_ENABLED && <Route path="/research/:slug" element={<ArticlePage />} />}
        <Route path="/lab-results" element={<LabResultsPage />} />
        <Route path="/cart" element={<CartPage cart={cart} setCart={setCart} />} />
        <Route path="/checkout" element={<Navigate to="/cart" replace />} />
        <Route path="/dealer" element={<DealerDeskPage />} />
        </Route>
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/signup" element={<AuthPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/admin/orders" element={<AdminOrdersPage />} />
        <Route path="/admin/finance" element={<AdminFinancePage />} />
        <Route path="/admin/inventory" element={<AdminInventoryPage />} />
        <Route path="/admin/dealers" element={<AdminDealersPage />} />
        <Route path="/admin" element={<Navigate to="/admin/orders" replace />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/faq" element={<FAQPage />} />
        <Route path="/testing-standards" element={<TestingStandardsPage />} />
        <Route path="/shipping" element={<ShippingPage />} />
        <Route path="/returns" element={<ReturnsPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/security" element={<SecurityPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </div>
      </div>
      </div>
    </div>
  );
}
