export function validateCheckout(f) {
  const e = {};
  if (f.name.trim().length < 2) e.name = "Enter your full name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) e.email = "Enter a valid email.";
  if (f.phone && !/^[0-9+\-\s()]{7,20}$/.test(f.phone.trim())) e.phone = "Enter a valid phone number.";
  if (!f.line1.trim()) e.line1 = "Enter the street address.";
  if (!f.city.trim()) e.city = "Enter the city.";
  if (!f.state.trim()) e.state = "Enter the state.";
  if (!/^[1-9][0-9]{5}$/.test(f.pincode.trim())) e.pincode = "Enter a 6 digit PIN code.";
  return e;
}
