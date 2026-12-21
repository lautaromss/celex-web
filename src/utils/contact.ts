import { SITE_CONTACT } from '../config/site';

export function buildWhatsAppUrl(message?: string): string {
  const base = `https://wa.me/${SITE_CONTACT.whatsappNumber}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function buildMailtoUrl(subject: string, body?: string): string {
  const params = new URLSearchParams();
  params.set('subject', subject);
  if (body) {
    params.set('body', body);
  }
  // URLSearchParams encodes spaces as '+'; mailto clients prefer '%20'.
  const query = params.toString().replace(/\+/g, '%20');
  return `mailto:${SITE_CONTACT.email}?${query}`;
}
