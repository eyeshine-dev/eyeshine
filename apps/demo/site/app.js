// Whisker Café — shared page behaviour: clock, promo banner, regression
// variants and the booking form. No dependencies, no external resources.

const PROMOS = [
  "Today: 10% off all cakes",
  "Happy hour: 2×1 on lattes from 17:00",
  "Today: 15% off cheesecake",
  "Weekend deal: €1 off any tea",
];

const variant = document.documentElement.dataset.variant ?? "";

function pad2(value) {
  return String(value).padStart(2, "0");
}

function startClock() {
  const clock = document.querySelector('[data-testid="clock"]');
  if (!clock) {
    return;
  }
  const render = () => {
    const now = new Date();
    clock.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  };
  render();
  setInterval(render, 1000);
}

function pickPromo() {
  if (variant === "promo-wrong") {
    return "Closed today for maintenance";
  }
  const raw = new URLSearchParams(window.location.search).get("promo");
  if (raw !== null && /^-?\d+$/.test(raw.trim())) {
    const index = Number.parseInt(raw, 10);
    return PROMOS[((index % PROMOS.length) + PROMOS.length) % PROMOS.length];
  }
  return PROMOS[Math.floor(Math.random() * PROMOS.length)];
}

function initPromo() {
  const promo = document.querySelector('[data-testid="promo"]');
  if (promo) {
    promo.textContent = pickPromo();
  }
}

function applyPriceChange() {
  if (variant !== "price-change") {
    return;
  }
  const price = document.querySelector('[data-testid="item-latte"] .price');
  if (price) {
    price.textContent = "€3.10";
  }
}

function applyBrokenImage() {
  if (variant !== "broken-image") {
    return;
  }
  const card = document.querySelector('[data-testid="cat-milo"]');
  const drawing = card?.querySelector("svg");
  if (!drawing) {
    return;
  }
  const box = document.createElement("div");
  box.className = "broken-image";
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", "Image unavailable");
  drawing.replaceWith(box);
}

function initBookingDate() {
  const input = document.querySelector('[data-testid="date"]');
  if (!input) {
    return;
  }
  const now = new Date();
  input.value = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function initBookingForm() {
  const form = document.querySelector(".booking");
  const confirmation = document.querySelector(".confirmation");
  if (!form) {
    return;
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (confirmation) {
      confirmation.hidden = false;
    }
  });
}

startClock();
initPromo();
applyPriceChange();
applyBrokenImage();
initBookingDate();
initBookingForm();

document.documentElement.dataset.ready = "true";
