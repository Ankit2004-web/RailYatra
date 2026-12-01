const SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

let scriptPromise = null;

export function loadRazorpayScript() {
  if (typeof window !== 'undefined' && window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }

  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${SCRIPT_URL}"]`);
    if (existing && window.Razorpay) {
      resolve(window.Razorpay);
      return;
    }

    const script = existing || document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else {
        scriptPromise = null;
        reject(new Error('Razorpay SDK failed to initialize'));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Failed to load Razorpay checkout. Check your network or ad blocker.'));
    };
    if (!existing) document.body.appendChild(script);
  });

  return scriptPromise;
}

/**
 * Opens Razorpay checkout modal and resolves with payment response on success.
 */
export async function openRazorpayCheckout({
  key,
  orderId,
  amount,
  currency = 'INR',
  name = 'RailYatra',
  description,
  prefill = {},
  notes = {},
  method
}) {
  if (!key || key === 'dev_mode') {
    throw new Error('Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.');
  }
  if (!orderId) {
    throw new Error('Payment order is missing. Please try again.');
  }

  const Razorpay = await loadRazorpayScript();

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const { method: _ignoredMethod, ...safePrefill } = prefill || {};
    const options = {
      key,
      amount,
      currency,
      name,
      description,
      image: `${window.location.origin}/logo.png`,
      order_id: orderId,
      prefill: {
        name: safePrefill.name || '',
        email: safePrefill.email || '',
        contact: safePrefill.contact || ''
      },
      notes,
      theme: { color: '#12B8B8' },
      retry: { enabled: true, max_count: 2 },
      handler(response) {
        settle(resolve, response);
      },
      modal: {
        ondismiss() {
          settle(reject, new Error('Payment cancelled'));
        }
      }
    };

    if (method) {
      options.config = {
        display: {
          preferences: { show_default_blocks: true }
        }
      };
    }

    const instance = new Razorpay(options);

    instance.on('payment.failed', (response) => {
      const msg = response.error?.description
        || response.error?.reason
        || 'Payment failed at Razorpay';
      settle(reject, new Error(msg));
    });

    instance.open();
  });
}
