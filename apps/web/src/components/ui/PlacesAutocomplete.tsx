import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { countryCodeFor } from '../../lib/countries';
import { placesSuggestionRequest } from '../../lib/placesRequest';
import type { PlaceHoursPeriod } from '../../lib/placeHours';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Building2, Loader2, MapPin, Search } from 'lucide-react';

export interface PlaceResult {
  placeName: string;
  streetAddress: string;
  city: string;
  stateProvince: string;
  postalCode: string;
  country: string;
  neighborhood: string;
  /**
   * Coordinates of the selected place.
   *
   * Google resolves these as part of the same fetchFields call that already
   * returns the address components, so capturing them costs no extra request
   * and no separate geocoding service. Null when Places declines to supply a
   * location for the chosen prediction — callers must treat "no coordinates"
   * as a real state rather than defaulting to 0,0, which renders as a pin in
   * the Gulf of Guinea.
   */
  latitude: number | null;
  longitude: number | null;
  /**
   * Google's stable identifier for the selected place.
   *
   * Kept alongside the coordinates because it is the only key that lets a later
   * pass ask Google the same question again — the coordinate backfill for
   * restaurants that signed up before this capture existed is keyed on it
   * (`scripts/backfill_restaurant_coordinates.py`). Null when the prediction
   * carried no place id.
   */
  googlePlaceId: string | null;
  /**
   * The country's ISO alpha-2 code as Google wrote it (the `country`
   * component's short text), or null. Free: it rides on addressComponents.
   */
  countryCode?: string | null;
  /**
   * The place's own phone and its UTC offset now. Asked only when the caller
   * passes `withContact` (the first house, OB-7): the phone moves the Place
   * Details call to a higher-priced field tier, so a branch or an address
   * editor never pays for it.
   */
  phone?: string | null;
  utcOffsetMinutes?: number | null;
  /**
   * The place's own website, asked on the same `withContact` call. It sits in
   * the same Place Details tier as the phone, so asking it adds no SKU.
   */
  websiteUri?: string | null;
  /**
   * The place's regular opening periods, as plain data (r109 onboarding g1).
   * Asked with the phone: both are Place Details Enterprise fields, so the
   * call's tier does not change. Null when Google has no hours for the place.
   */
  openingPeriods?: PlaceHoursPeriod[] | null;
}

interface SuggestionRow {
  prediction: google.maps.places.PlacePrediction;
  main: string;
  secondary: string;
  types: string[];
}

interface PlacesAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onPlaceSelect: (place: PlaceResult) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  country?: string;
  id?: string;
  locationBias?: { latitude: number; longitude: number } | null;
  /** Also ask Google for the place's phone and UTC offset (see PlaceResult). */
  withContact?: boolean;
}

// The name -> alpha-2 table that used to live here is RETIRED (ADR 0117 Q33,
// 2026-09-05). It held 113 pairs and spelled Türkiye "Turkey", so the country
// Google itself writes into `restaurants.country` matched nothing and the
// region bias below was silently dropped on every Turkish address — measured on
// the three live Turkish and British rows. One table now, keyed by the code
// rather than by a name that changes: `lib/countries.ts`.

/** Setup problems are not the owner's to fix; the address can still be typed. */
const ADDRESS_SEARCH_NEEDS_SETUP = 'Address search is not available right now. Type the address by hand.';
const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

// ── singleton: load the new Places library once ───────────────────────────────
type NewPlacesLib = typeof google.maps.places;
let placesLib: NewPlacesLib | null = null;
let loadPromise: Promise<void> | null = null;

async function ensurePlaces(): Promise<NewPlacesLib> {
  if (!MAPS_API_KEY) throw new Error('VITE_GOOGLE_MAPS_API_KEY not set');
  if (placesLib) return placesLib;
  if (!loadPromise) {
    setOptions({ key: MAPS_API_KEY, language: 'en' });
    loadPromise = (importLibrary('places') as Promise<NewPlacesLib>).then((lib) => {
      placesLib = lib;
    });
  }
  await loadPromise;
  return placesLib!;
}

let warmScheduled = false;

/**
 * Starts loading the Places library before anyone types, so the first
 * suggestion waits one request, not the script plus one request (r105
 * onboarding g3). Idle-time, once, errors swallowed (a failed load surfaces
 * where a search needs it, as before), and a no-op when no key is set.
 */
export function warmPlaces(): void {
  if (!MAPS_API_KEY || warmScheduled) return;
  warmScheduled = true;
  const run = () => {
    ensurePlaces().catch(() => {});
  };
  const idle = (
    window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (idle) idle.call(window, run, { timeout: 2000 });
  else window.setTimeout(run, 200);
}

function parseAddressComponents(
  components: google.maps.places.AddressComponent[],
): PlaceResult {
  const get = (type: string) =>
    components.find((c) => c.types.includes(type))?.longText ?? '';

  const streetNumber = get('street_number');
  const route = get('route');

  return {
    // Coordinates are not in addressComponents — they come from place.location
    // and are attached by the caller after fetchFields resolves. Initialised
    // null rather than omitted so the type stays honest about what this
    // function can and cannot know.
    latitude: null,
    longitude: null,
    googlePlaceId: null,
    placeName: '',
    streetAddress: [streetNumber, route].filter(Boolean).join(' '),
    city:
      get('locality') ||
      get('sublocality') ||
      get('administrative_area_level_3') ||
      get('postal_town') ||
      '',
    stateProvince: get('administrative_area_level_1'),
    postalCode: get('postal_code'),
    country: get('country'),
    countryCode:
      components.find((c) => c.types.includes('country'))?.shortText?.toUpperCase() || null,
    neighborhood: get('neighborhood') || get('sublocality_level_1') || '',
  };
}

function isEstablishment(types: string[]) {
  return types.some((t) =>
    ['establishment', 'restaurant', 'food', 'lodging', 'store'].includes(t),
  );
}

// ── component ────────────────────────────────────────────────────────────────
export function PlacesAutocomplete({
  value,
  onChange,
  onPlaceSelect,
  placeholder = 'Start typing an address…',
  className,
  disabled,
  country,
  id,
  locationBias,
  withContact = false,
}: PlacesAutocompleteProps) {
  const [query, setQuery] = useState(value);
  const [rows, setRows] = useState<SuggestionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [apiError, setApiError] = useState<string | null>(null);

  const isFocused = useRef(false);
  const prevCountry = useRef(country);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isFocused.current) setQuery(value);
  }, [value]);

  useEffect(() => {
    if (country === prevCountry.current) return;
    prevCountry.current = country;
    setRows([]);
    setOpen(false);
    if (isFocused.current && query.trim().length >= 2) search(query, country);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country]);

  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        isFocused.current = false;
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [locationBias]);

  const search = useCallback((q: string, countryName?: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);

    const trimmed = q.trim();
    if (trimmed.length < 2) {
      setRows([]);
      setOpen(false);
      return;
    }

    timerRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        setApiError(null);
        const lib = await ensurePlaces();
        const iso = countryCodeFor(countryName);

        const { suggestions } = await lib.AutocompleteSuggestion.fetchAutocompleteSuggestions(
          placesSuggestionRequest(trimmed, {
            countryIso: iso,
            locationBias,
          }),
        );

        const next: SuggestionRow[] = suggestions
          .slice(0, 5)
          .filter((s) => s.placePrediction != null && s.placePrediction.mainText != null)
          .map((s) => ({
            prediction: s.placePrediction!,
            main: s.placePrediction!.mainText!.text,
            secondary: s.placePrediction!.secondaryText?.text ?? '',
            types: s.placePrediction!.types,
          }));

        setRows(next);
        setOpen(next.length > 0);
        setActiveIndex(-1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[PlacesAutocomplete]', msg);
        // Surface actionable errors — billing / API-not-enabled are the most common
        if (msg.includes('BillingNotEnabled') || msg.includes('billing')) {
          setApiError(ADDRESS_SEARCH_NEEDS_SETUP);
        } else if (msg.includes('ApiNotActivated') || msg.includes('not activated') || msg.includes('places')) {
          setApiError(ADDRESS_SEARCH_NEEDS_SETUP);
        } else if (msg.includes('RefererNotAllowed') || msg.includes('referer')) {
          setApiError(ADDRESS_SEARCH_NEEDS_SETUP);
        } else if (msg.includes('VITE_GOOGLE_MAPS_API_KEY')) {
          setApiError('Address search is not set up yet. Type the address by hand.');
        } else {
          setApiError(`Maps error: ${msg.slice(0, 80)}`);
        }
      } finally {
        setLoading(false);
      }
    }, 220);
  }, [locationBias]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const q = e.target.value;
    setQuery(q);
    onChange(q);
    search(q, country);
  }

  async function handleSelect(row: SuggestionRow) {
    setQuery(row.main);
    onChange(row.main);
    setOpen(false);
    setRows([]);

    try {
      const place = row.prediction.toPlace();
      await place.fetchFields({
        fields: withContact
          ? ['addressComponents', 'formattedAddress', 'location', 'internationalPhoneNumber', 'utcOffsetMinutes', 'websiteURI', 'regularOpeningHours']
          : ['addressComponents', 'formattedAddress', 'location'],
      });

      if (!place.addressComponents) return;

      const result = parseAddressComponents(place.addressComponents);
      result.placeName = row.main;
      if (!result.streetAddress && place.formattedAddress) {
        result.streetAddress = place.formattedAddress.split(',')[0].trim();
      }
      result.latitude = place.location?.lat() ?? null;
      result.longitude = place.location?.lng() ?? null;
      // `placeId` is on the prediction itself, so it survives even when
      // fetchFields declines to return a location.
      result.googlePlaceId = row.prediction.placeId ?? null;
      if (withContact) {
        result.phone = place.internationalPhoneNumber ?? null;
        result.utcOffsetMinutes = typeof place.utcOffsetMinutes === 'number' ? place.utcOffsetMinutes : null;
        result.websiteUri = place.websiteURI ?? null;
        result.openingPeriods = place.regularOpeningHours?.periods?.map((period) => ({
          open: { day: period.open.day, hour: period.open.hour, minute: period.open.minute },
          close: period.close ? { day: period.close.day, hour: period.close.hour, minute: period.close.minute } : null,
        })) ?? null;
      }
      onPlaceSelect(result);
    } catch (err) {
      console.warn('[PlacesAutocomplete] getDetails failed', err);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, -1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      handleSelect(rows[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  if (!MAPS_API_KEY) {
    return (
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        className={[
          'flex h-10 w-full rounded-lg border border-input bg-background',
          'px-3 py-2 text-sm text-gray-900',
          'placeholder:text-gray-400',
          'transition-[border-color,box-shadow] duration-150',
          'focus-visible:outline-none focus-visible:ring-2',
          'focus-visible:ring-wine-500/25 focus-visible:border-wine-400',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      />
    );
  }

  return (
    <div ref={wrapperRef} className="relative">
      {apiError && (
        <div className="flex items-start gap-1.5 mb-1.5 text-[11px] text-amber-600 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5">
          <AlertCircle className="w-3 h-3 mt-0.5 flex-shrink-0" />
          <span>{apiError}</span>
        </div>
      )}
      <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none z-10" />

      <input
        id={id}
        ref={inputRef}
        value={query}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          isFocused.current = true;
          if (rows.length > 0) setOpen(true);
        }}
        onBlur={() => {
          isFocused.current = false;
        }}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-autocomplete="list"
        className={[
          'flex h-10 w-full rounded-lg border border-input bg-background',
          'pl-9 pr-9 py-2 text-sm text-gray-900',
          'placeholder:text-gray-400',
          'transition-[border-color,box-shadow] duration-150',
          'focus-visible:outline-none focus-visible:ring-2',
          'focus-visible:ring-wine-500/25 focus-visible:border-wine-400',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      />

      {loading && (
        <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-wine-400 animate-spin" />
      )}

      {open && rows.length > 0 && (
        <div
          role="listbox"
          className={[
            'absolute z-50 w-full mt-2 overflow-hidden',
            'bg-white border border-gray-100',
            'rounded-2xl shadow-[0_8px_32px_-4px_rgba(0,0,0,0.12),0_2px_8px_-2px_rgba(0,0,0,0.06)]',
            'animate-in fade-in-0 slide-in-from-top-2 duration-150',
          ].join(' ')}
        >
          {country && (
            <div className="flex items-center gap-2.5 px-4 pt-3 pb-2">
              <MapPin className="h-3 w-3 text-wine-400 flex-shrink-0" />
              <span className="text-[11px] font-semibold tracking-[0.08em] uppercase text-gray-400">
                {country}
              </span>
              <span className="flex-1 h-px bg-gray-100" />
            </div>
          )}

          <ul className="py-1">
            {rows.map((row, i) => {
              const isActive = i === activeIndex;
              const isPlace = isEstablishment(row.types);
              return (
                <li
                  key={row.prediction.placeId}
                  role="option"
                  aria-selected={isActive}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(row);
                  }}
                  onMouseEnter={() => setActiveIndex(i)}
                  className={[
                    'flex items-center gap-3 px-3 mx-2 py-2.5 cursor-pointer select-none',
                    'rounded-xl transition-all duration-75',
                    isActive
                      ? 'bg-wine-50 shadow-[inset_0_0_0_1px_rgba(127,29,29,0.06)]'
                      : 'hover:bg-gray-50',
                  ].join(' ')}
                >
                  <div
                    className={[
                      'flex-shrink-0 w-8 h-8 rounded-xl flex items-center justify-center transition-colors duration-75',
                      isActive ? 'bg-wine-100' : 'bg-gray-100',
                    ].join(' ')}
                  >
                    {isPlace ? (
                      <Building2
                        className={`h-3.5 w-3.5 ${isActive ? 'text-wine-600' : 'text-gray-400'}`}
                      />
                    ) : (
                      <MapPin
                        className={`h-3.5 w-3.5 ${isActive ? 'text-wine-600' : 'text-gray-400'}`}
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p
                      className={[
                        'text-[13px] font-medium leading-tight truncate',
                        isActive ? 'text-wine-900' : 'text-gray-800',
                      ].join(' ')}
                    >
                      {row.main}
                    </p>
                    {row.secondary && (
                      <p className="text-[11px] text-gray-400 truncate mt-0.5 leading-tight">
                        {row.secondary}
                      </p>
                    )}
                  </div>

                  {isActive && (
                    <svg
                      className="flex-shrink-0 h-3 w-3 text-wine-400"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-end gap-1.5 px-4 py-2 border-t border-gray-50">
            <span className="text-[11px] text-gray-300 tracking-wide">powered by</span>
            <svg viewBox="0 0 54 18" className="h-2.5 opacity-30" aria-label="Google">
              <text y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#4285F4">G</text>
              <text x="10" y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#EA4335">o</text>
              <text x="19" y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#FBBC05">o</text>
              <text x="28" y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#4285F4">g</text>
              <text x="37" y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#34A853">l</text>
              <text x="43" y="14" fontSize="14" fontFamily="Arial, sans-serif" fontWeight="700" fill="#EA4335">e</text>
            </svg>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
