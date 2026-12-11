// Property number shown to users, e.g. "TEL-SP-921": state (3 letters) -
// listing kind - a stable number from the property id.
const commercialDevelopmentTypes = ['commercial-plot', 'office-space', 'retail', 'hospitality', 'industrial'];
const apartmentLikeTypes = ['apartment', 'standalone', 'high-rise', 'gated-community', 'group-house'];

type NumberedProperty = { _id?: string; listingIntent?: string; developmentType?: string; state?: string; city?: string };

export const getPropertyNumberPrefix = (property: NumberedProperty, fallbackIntent = 'development') => {
  const intent = String(property?.listingIntent || fallbackIntent || 'development').toLowerCase();
  const type = String(property?.developmentType || '').toLowerCase();
  if (commercialDevelopmentTypes.includes(type)) return 'CP';
  if (intent === 'sell' && apartmentLikeTypes.includes(type)) return 'SF';
  if (intent === 'buy') return 'BY';
  if (intent === 'sell') return 'SP';
  return 'DP';
};

const getPropertyStatePrefix = (property: NumberedProperty) => {
  const state = String(property?.state || property?.city || 'Telangana').replace(/[^a-z]/gi, '').toUpperCase();
  return (state || 'TEL').slice(0, 3).padEnd(3, 'X');
};

export const getPropertyNumber = (property: NumberedProperty, fallbackIntent = 'development') => {
  const id = String(property?._id || '');
  const stableNumber = id.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return `${getPropertyStatePrefix(property)}-${getPropertyNumberPrefix(property, fallbackIntent)}-${101 + (stableNumber % 900)}`;
};

// "tel sp 921", "TEL-SP-921", "telsp921" all compare equal.
export const normalizePropertyNumber = (value: string) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
