// src/components/checkout/Checkout.jsx
import React, { useState, useEffect, useRef } from "react";
import { useCart } from "../context/CartContext";
import { useNavigate } from "react-router-dom";
import {
  collection,
  addDoc,
  serverTimestamp,
  doc,
  getDoc,
  updateDoc,
  increment, 
  query,
  where,
  getDocs,
  writeBatch, 
} from "firebase/firestore";
import { auth, db } from "../firebase"; // Ensure auth is imported
import { onAuthStateChanged } from "firebase/auth";
import emailjs from '@emailjs/browser';
import ReactGA from 'react-ga4';
import { ShieldCheck, BadgeCheck, Truck } from "lucide-react";
import { pixelTrack } from "../lib/metaPixel";
import {
  findPromoByCode,
  fetchPromoOrders,
  validatePromo,
  computePromoDiscount,
  customerUses,
  describeDiscount,
} from "../lib/promo";
import { DEFAULT_COD_FEE, normalizeCodFee, codFeeFor } from "../lib/codFee";

const EMAILJS_SERVICE_ID = 'service_gl98ck9';
const EMAILJS_TEMPLATE_ID = 'template_y2k0ghw';
const EMAILJS_PUBLIC_KEY = 'jbKrDobPuQ9Eoy-Wl'; 

export default function Checkout() {
  const { cart = [], clearCart } = useCart();
  const navigate = useNavigate();

  // Ensures begin_checkout / InitiateCheckout fire only ONCE per checkout visit,
  // not on every cart/subtotal change (e.g. editing quantity or applying a promo).
  const checkoutTracked = useRef(false);

  // --- FORM STATE ---
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [form, setForm] = useState({
    phone: "",
    governorate: "",
    address: "",
    email: "", 
  });

  // --- SHIPPING STATE ---
  const [shippingRates, setShippingRates] = useState([]); 
  const [currentShippingCost, setCurrentShippingCost] = useState(0);
  const [fetchingRates, setFetchingRates] = useState(true);

  const [loading, setLoading] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoOrders, setPromoOrders] = useState([]); // orders that already used appliedPromo
  const [promoError, setPromoError] = useState("");
  const [applyingPromo, setApplyingPromo] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("InstaPay");
  const [instapayPhone, setInstapayPhone] = useState("");
  const [formError, setFormError] = useState("");
  const [codFeeSetting, setCodFeeSetting] = useState(DEFAULT_COD_FEE);

  // --- LOYALTY STATE ---
  const [loyaltyDiscount, setLoyaltyDiscount] = useState(0);
  const [loyaltyMessage, setLoyaltyMessage] = useState("");
  // Previous orders for the typed email (null = not checked yet). Used by promo rules too.
  const [customerOrderCount, setCustomerOrderCount] = useState(null);

  // --- 1. FETCH DYNAMIC SHIPPING RATES ---
  useEffect(() => {
    const fetchRates = async () => {
      try {
        const querySnapshot = await getDocs(collection(db, "shippingRates"));
        const rates = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setShippingRates(rates.sort((a, b) => a.governorate.localeCompare(b.governorate)));
      } catch (error) {
        console.error("Error fetching rates:", error);
      } finally {
        setFetchingRates(false);
      }
    };
    fetchRates();

    // COD fee is set by the admin; keep the default if it can't be read.
    getDoc(doc(db, "siteSettings", "payments"))
      .then(snap => { if (snap.exists()) setCodFeeSetting(normalizeCodFee(snap.data().codFee)); })
      .catch(error => console.error("Error fetching COD fee:", error));
  }, []);

  // --- 2. LOYALTY LOGIC: Check previous orders by email ---
  useEffect(() => {
    const checkLoyalty = async () => {
      const emailToCheck = form.email.trim().toLowerCase();
      if (!emailToCheck) {
        setLoyaltyDiscount(0);
        setLoyaltyMessage("");
        setCustomerOrderCount(null);
        return;
      }

      try {
        const q = query(collection(db, "orders"), where("email", "==", emailToCheck));
        const snap = await getDocs(q);
        const orderCount = snap.size;
        setCustomerOrderCount(orderCount);

        // Reward every 5th order (4 prev orders, 9 prev orders, etc)
        if (orderCount > 0 && (orderCount + 1) % 5 === 0) {
          setLoyaltyDiscount(25);
          setLoyaltyMessage(`🎉 Loyalty Reward: 30% OFF applied to your order #${orderCount + 1}!`);
        } else {
          setLoyaltyDiscount(0);
          setLoyaltyMessage("");
        }
      } catch (err) {
        console.error("Loyalty Check Error:", err);
      }
    };

    const timer = setTimeout(() => checkLoyalty(), 1000); // Debounce check
    return () => clearTimeout(timer);
  }, [form.email]);

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
    if (e.target.name === "governorate") {
        const selected = shippingRates.find(r => r.governorate === e.target.value);
        setCurrentShippingCost(selected ? selected.price : 0);
    }
  };

  const handleApplyPromo = async () => {
    setPromoError("");
    const input = promoInput.trim();
    if (!input) return;
    if (cart.some((item) => item.isBundle)) {
      setPromoError("Promo codes can't be combined with bundles.");
      return;
    }

    setApplyingPromo(true);
    try {
      const promo = await findPromoByCode(input);
      if (!promo) {
        setPromoError("Promo code not found.");
        return;
      }

      const usedBy = await fetchPromoOrders(promo.code);
      // Only hard failures (expired, used up, ...) are rejected here. Soft ones like the
      // minimum order stay attached and show a hint until the cart qualifies.
      const check = validatePromo(promo, { subtotal, usedCount: usedBy.length });
      if (!check.ok && check.blocking) {
        setPromoError(check.reason);
        return;
      }

      setAppliedPromo(promo);
      setPromoOrders(usedBy);
      setPromoInput("");
    } catch (error) {
      console.error("Error applying promo:", error);
      setPromoError("Failed to apply promo code.");
    } finally {
      setApplyingPromo(false);
    }
  };

  const removePromo = () => {
    setAppliedPromo(null);
    setPromoOrders([]);
    setPromoError("");
  };

  // --- TOTALS CALCULATION ---
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  // Bundles are already discounted, so promo codes are off while one is in the bag.
  const hasBundle = cart.some((item) => item.isBundle);

  // Re-checked on every render, so cart edits / email changes are always reflected.
  const promoCheck = appliedPromo
    ? validatePromo(appliedPromo, {
        subtotal,
        usedCount: promoOrders.length,
        customerUseCount: customerUses(promoOrders, { email: form.email, phone: form.phone }),
        customerOrderCount: customerOrderCount || 0,
        customerKnown: customerOrderCount !== null,
      })
    : null;
  let promoDiscountAmount = promoCheck?.ok && !hasBundle ? computePromoDiscount(appliedPromo, subtotal) : 0;

  // Promo first, then loyalty on what's left. A promo that doesn't stack with the
  // loyalty reward is dropped when the reward is worth more (customer gets the better one).
  let promoLostToLoyalty = false;
  if (promoDiscountAmount > 0 && loyaltyDiscount > 0 && appliedPromo.stackWithLoyalty === false) {
    if ((loyaltyDiscount / 100) * subtotal >= promoDiscountAmount) {
      promoDiscountAmount = 0;
      promoLostToLoyalty = true;
    }
  }
  const promoApplied = promoDiscountAmount > 0;
  const loyaltyBlockedByPromo =
    promoApplied && loyaltyDiscount > 0 && appliedPromo.stackWithLoyalty === false;

  const subtotalAfterPromo = subtotal - promoDiscountAmount;
  const loyaltyDiscountAmount = loyaltyBlockedByPromo ? 0 : (loyaltyDiscount / 100) * subtotalAfterPromo;

  const codFee = codFeeFor(paymentMethod, codFeeSetting);
  const total = subtotalAfterPromo - loyaltyDiscountAmount + currentShippingCost + codFee;
  
  useEffect(() => {
    // Fire once, the first time checkout is opened with items in the cart.
    if (cart.length > 0 && !checkoutTracked.current) {
        checkoutTracked.current = true;

        ReactGA.event('begin_checkout', {
            currency: "EGP",
            value: subtotal,
            items: cart.map(item => ({
                item_id: item.id,
                item_name: item.title,
                price: item.price,
                quantity: item.quantity,
            }))
        });

        // --- Meta Pixel: InitiateCheckout ---
        pixelTrack('InitiateCheckout', {
            currency: "EGP",
            value: subtotal,
            num_items: cart.reduce((sum, item) => sum + (item.quantity || 1), 0),
            content_ids: cart.map(item => item.id),
        });
    }
  }, [cart, subtotal]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError("");
    const fullName = `${firstName.trim()} ${lastName.trim()}`;

    if (!firstName.trim() || !lastName.trim() || !form.phone || !form.governorate || !form.address || !form.email) {
      setFormError("Please fill in all required fields.");
      return;
    }
    if (!cart.length) {
      setFormError("Your cart is empty.");
      return;
    }
    if (paymentMethod === "InstaPay" && !instapayPhone.trim()) {
      setFormError("Please enter your InstaPay mobile number.");
      return;
    }

    setLoading(true);
    const batch = writeBatch(db);
    let validationFailed = false;

    try {
      // Re-check the promo against fresh data: another customer may have used the last
      // slot, or the admin may have paused/edited it since it was applied.
      if (appliedPromo && promoApplied) {
        const freshPromo = await findPromoByCode(appliedPromo.code);
        const freshOrders = freshPromo ? await fetchPromoOrders(freshPromo.code) : [];
        const emailOrders = await getDocs(query(collection(db, "orders"), where("email", "==", form.email.trim().toLowerCase())));
        const freshCheck = freshPromo
          ? validatePromo(freshPromo, {
              subtotal,
              usedCount: freshOrders.length,
              customerUseCount: customerUses(freshOrders, { email: form.email, phone: form.phone }),
              customerOrderCount: emailOrders.size,
              customerKnown: true,
            })
          : { ok: false, reason: "This promo code is no longer available." };
        const freshAmount = freshCheck.ok ? computePromoDiscount(freshPromo, subtotal) : 0;
        if (!freshCheck.ok || freshAmount !== promoDiscountAmount) {
          if (freshPromo) {
            setAppliedPromo(freshPromo);
            setPromoOrders(freshOrders);
          } else {
            removePromo();
          }
          setCustomerOrderCount(emailOrders.size);
          setFormError(
            freshCheck.ok
              ? "Your promo code was updated. Please review your new total and confirm again."
              : `${freshCheck.reason} Please review your total and confirm again.`
          );
          setLoading(false);
          return;
        }
      }

      // A bundle that was unpublished after it went in the bag can't be bought any more.
      for (const item of cart.filter((i) => i.isBundle)) {
        const bundleSnap = await getDoc(doc(db, "bundles", item.bundleId));
        if (!bundleSnap.exists() || !bundleSnap.data().published) {
          setFormError(`Sorry, the "${item.title}" offer has ended. Please remove it from your bag.`);
          setLoading(false);
          return;
        }
      }

      // Total stock the whole bag needs per item — a bundle can hold the same perfume
      // twice, and a perfume can also be in the bag on its own.
      const needs = new Map(); // "products/ID" | "samples/ID" -> { qty, title }
      const need = (path, qty, title) => {
        const cur = needs.get(path);
        needs.set(path, { qty: (cur?.qty || 0) + qty, title: cur?.title || title });
      };
      for (const item of cart) {
        if (item.isBundle) {
          for (const c of item.components || []) need(`${c.kind === "sample" ? "samples" : "products"}/${c.id}`, item.quantity || 1, c.title);
        } else if (item.isCustomSet) {
          for (const sample of item.selectedSamples) need(`samples/${sample.docId}`, 1, sample.title);
        } else {
          need(`products/${item.id}`, item.quantity, item.title);
        }
      }

      for (const [path, { qty, title }] of needs) {
        const [col, id] = path.split("/");
        const snap = await getDoc(doc(db, col, id));
        if (!snap.exists() || Number(snap.data().stock) < qty) {
          setFormError(
            col === "samples"
              ? `Sorry, the "${title}" tester just went out of stock. Please adjust your bag.`
              : `Sorry, "${title}" doesn't have enough stock. Please adjust your bag.`
          );
          validationFailed = true;
          break;
        }
      }

      if (validationFailed) { setLoading(false); return; }

      for (const [path, { qty }] of needs) {
        const [col, id] = path.split("/");
        batch.update(doc(db, col, id), { stock: increment(-qty) });
      }
      await batch.commit();

      const orderItems = cart.map(item => ({
        id: item.id,
        title: item.title,
        price: item.price,
        quantity: item.quantity,
        // --- Added size capture below ---
        size: item.size || null, 
        ...(item.isCustomSet && { 
            isCustomSet: true, 
            selectedSamples: item.selectedSamples.map(s => s.title),
            priceDetails: item.priceDetails 
        }),
        ...(item.isBundle && {
            isBundle: true,
            bundleId: item.bundleId,
            originalPrice: item.originalPrice,
            components: (item.components || []).map((c) => ({ kind: c.kind, id: c.id, title: c.title, price: c.price, free: !!c.free, slot: c.slot || "" })),
        })
      }));

      const orderData = {
        customerName: fullName, 
        phoneNumber: form.phone,
        governorate: form.governorate,
        email: form.email.toLowerCase(),
        address: form.address,
        items: orderItems,
        subtotal,
        shipping: currentShippingCost,
        codFee,
        discount: promoDiscountAmount + loyaltyDiscountAmount, // Combined discount for records
        promoDiscount: promoDiscountAmount,
        loyaltyDiscountAmount,
        total,
        // Only record the code when it actually gave a discount — this is what usage limits count.
        promoCode: promoApplied ? appliedPromo.code : null,
        loyaltyApplied: loyaltyDiscountAmount > 0,
        isLoyaltyOrder: loyaltyDiscountAmount > 0, // THE FLAG FOR ADMIN DASHBOARD
        paymentMethod: paymentMethod, 
        instapayPhone: paymentMethod === "InstaPay" ? instapayPhone.trim() : null,
        createdAt: serverTimestamp(),
        status: "New",
      };

      const docRef = await addDoc(collection(db, "orders"), orderData);
      const orderId = docRef.id;

      // Telegram alert to the owners (fire-and-forget: never blocks or breaks the order).
      try {
        fetch("/api/notify-order", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId }),
          keepalive: true,
        }).catch(() => {});
      } catch { /* ignore */ }

      ReactGA.event('purchase', {
          transaction_id: orderId,
          value: total,
          shipping: currentShippingCost,
          currency: "EGP",
          coupon: promoApplied ? appliedPromo.code : undefined,
          items: orderItems.map(item => ({ item_id: item.id, item_name: item.title, price: item.price, quantity: item.quantity }))
      });

      // --- Meta Pixel: Purchase ---
      pixelTrack('Purchase', {
          currency: "EGP",
          value: total,
          num_items: orderItems.reduce((sum, item) => sum + (item.quantity || 1), 0),
          content_ids: orderItems.map(item => item.id),
          content_type: 'product',
      });

      await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
        customer_name: fullName, 
        customer_email: form.email, 
        order_id: orderId, 
        total: total.toFixed(2),
        subtotal: subtotal.toFixed(2),
        shipping_cost: currentShippingCost.toFixed(2),
        cod_fee: codFee.toFixed(2),
        payment_method: paymentMethod,
        governorate: form.governorate,
        address: form.address,
        order_details: orderItems.map(item => {
            const sizeInfo = item.size ? ` (${item.size})` : "";
            if (item.isBundle) return `${item.title}: ${(item.components || []).map((c) => `${c.title}${c.free ? " (free)" : ""}`).join(', ')}`;
            return item.isCustomSet
                ? `${item.title}: ${(item.selectedSamples || []).join(', ')}`
                : `${item.title}${sizeInfo} x ${item.quantity}`;
        }).join('\n'),
      }, EMAILJS_PUBLIC_KEY);

      clearCart();
      navigate("/confirmation", { state: { ...orderData, orderId, form: { ...form, name: fullName } } });
      
    } catch (error) {
      console.error("Error during checkout:", error);
      setFormError("Something went wrong while placing your order. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (cart.length === 0) {
    return (
      <div className="p-8 max-w-lg mx-auto text-center font-archivo min-h-[60vh] flex flex-col items-center justify-center">
        <h2 className="text-2xl font-black text-[#1C3C85] uppercase italic tracking-tighter mb-3">Your bag is empty</h2>
        <p className="text-gray-500 text-sm mb-6">Add a fragrance before checking out.</p>
        <button onClick={() => navigate("/products")} className="px-8 py-3 bg-[#1C3C85] text-white rounded-full font-black uppercase tracking-widest text-sm hover:bg-blue-800 transition">
          Shop the Collection
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto font-archivo">
      <h2 className="text-2xl md:text-3xl font-black mb-6 text-[#1C3C85] uppercase italic tracking-tighter">Confirm Your Order</h2>

      <form onSubmit={handleSubmit} className="grid lg:grid-cols-[1fr_360px] gap-6 lg:gap-8 items-start">

        {/* LEFT: Customer details */}
        <div className="space-y-4">
          <div className="flex gap-4">
              <input type="text" placeholder="First Name" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-1/2 border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none" required />
              <input type="text" placeholder="Last Name" value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-1/2 border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none" required />
          </div>
          <input type="email" name="email" placeholder="Email Address" value={form.email} onChange={handleChange} className="w-full border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none" required />
          <input type="tel" name="phone" placeholder="Phone Number" value={form.phone} onChange={handleChange} className="w-full border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none" required />

          <select
            name="governorate"
            value={form.governorate}
            onChange={handleChange}
            className="w-full border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none appearance-none"
            required
          >
            <option value="">{fetchingRates ? "Loading Shipping Rates..." : "Select Destination"}</option>
            {shippingRates.map(rate => (
              <option key={rate.id} value={rate.governorate}>
                {rate.governorate} — {rate.price} EGP
              </option>
            ))}
          </select>

          <textarea name="address" placeholder="Detailed Address" value={form.address} onChange={handleChange} className="w-full border p-3 rounded-xl bg-gray-50 focus:ring-2 focus:ring-blue-100 outline-none min-h-[100px]" required />

          {appliedPromo ? (
            <div className={`flex items-center justify-between gap-2 p-3 rounded-xl border ${promoApplied ? "bg-green-50 border-green-200" : "bg-amber-50 border-amber-200"}`}>
              <div className="min-w-0">
                <p className={`text-xs font-black uppercase tracking-widest ${promoApplied ? "text-green-700" : "text-amber-700"}`}>
                  {appliedPromo.code} · {describeDiscount(appliedPromo)}
                </p>
                <p className={`text-[11px] font-medium ${promoApplied ? "text-green-700" : "text-amber-700"}`}>
                  {promoApplied
                    ? `You save EGP ${promoDiscountAmount.toLocaleString()}${loyaltyBlockedByPromo ? " (can't be combined with your loyalty reward)" : ""}`
                    : hasBundle
                      ? "Promo codes can't be combined with bundles."
                      : promoLostToLoyalty
                        ? "Your loyalty reward is bigger, so we applied that instead."
                        : promoCheck?.reason}
                </p>
              </div>
              <button type="button" onClick={removePromo} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-red-600 shrink-0">Remove</button>
            </div>
          ) : (
            <div className="flex gap-2 items-center bg-gray-50 p-2 rounded-xl border">
              <input type="text" placeholder="Promo code" value={promoInput} onChange={e => setPromoInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); handleApplyPromo(); } }} className="flex-1 bg-transparent p-2 outline-none text-sm uppercase" />
              <button type="button" onClick={handleApplyPromo} disabled={applyingPromo} className="bg-[#1C3C85] text-white px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest disabled:opacity-50">{applyingPromo ? "..." : "Apply"}</button>
            </div>
          )}
          {promoError && <p className="text-red-500 text-[10px] font-bold uppercase ml-2">{promoError}</p>}

          {/* Loyalty Message Display */}
          {loyaltyMessage && <p className="text-orange-600 text-[10px] font-bold uppercase ml-2 animate-pulse">{loyaltyMessage}</p>}

          <div className="border border-gray-200 p-4 rounded-2xl space-y-4">
            <h3 className="text-xs font-black uppercase text-gray-400 tracking-widest">Payment Method</h3>

            <label className={`flex items-center p-4 border rounded-xl cursor-pointer transition-all ${paymentMethod === "InstaPay" ? 'border-purple-600 bg-purple-50 ring-2 ring-purple-100' : 'hover:bg-gray-50'}`}>
              <input type="radio" checked={paymentMethod === "InstaPay"} onChange={() => setPaymentMethod("InstaPay")} className="hidden" />
              <div className="flex-1">
                <span className="font-bold text-purple-700 block text-sm">InstaPay</span>
                <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">Instant Transfer</p>
              </div>
            </label>

            {paymentMethod === "InstaPay" && (
              <div className="p-4 bg-purple-100/50 rounded-xl space-y-3">
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-bold text-purple-800 uppercase tracking-tighter">1. Send to Mobile:</p>
                  <div className="flex items-baseline gap-3">
                    <span className="text-2xl font-black text-purple-900">01000775276</span>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText("01000775276")}
                      className="text-[10px] font-bold text-purple-600 underline uppercase tracking-widest"
                    >
                      Copy
                    </button>
                  </div>
                </div>
                <p className="text-xs font-bold text-purple-800 uppercase tracking-tighter pt-2">2. Your Transfer Number:</p>
                <input type="tel" placeholder="01xxxxxxxxx" value={instapayPhone} onChange={(e) => setInstapayPhone(e.target.value)} className="w-full border p-3 rounded-lg bg-white outline-none" required />
              </div>
            )}

            <label className={`flex items-center gap-3 p-4 border rounded-xl cursor-pointer transition-all ${paymentMethod === "COD" ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-100' : 'hover:bg-gray-50'}`}>
              <input
                type="radio"
                checked={paymentMethod === "COD"}
                onChange={() => setPaymentMethod("COD")}
                className="w-4 h-4 accent-blue-600"
              />
              <div className="flex-1">
                <span className="font-bold text-blue-700 block text-sm">Cash on Delivery (COD)</span>
                <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">Pay at doorstep</p>
                {codFeeSetting > 0 && (
                  <p className="text-[11px] text-gray-400 font-light mt-1">+{codFeeSetting.toLocaleString()} EGP cash on delivery fee, added to your total</p>
                )}
              </div>
            </label>
          </div>
        </div>

        {/* RIGHT: Order summary (sticky) */}
        <aside className="lg:sticky lg:top-8 self-start">
          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg p-6 space-y-4">
            <h3 className="text-sm font-black uppercase text-[#1C3C85] tracking-widest">Order Summary</h3>

            {/* Items */}
            <ul className="space-y-3 max-h-72 overflow-y-auto no-scrollbar">
              {cart.map((item) => (
                <li key={`${item.id}-${item.size || ''}`} className="flex gap-3">
                  <img
                    src={(item.images && item.images[0]) || item.image || "/images/placeholder.png"}
                    alt={item.title}
                    onError={(e) => { e.target.src = "/images/placeholder.png"; }}
                    className="w-14 h-16 rounded-lg object-cover bg-gray-100 flex-shrink-0 border border-gray-100"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold uppercase text-stone-800 truncate">{item.title}</p>
                    {item.isBundle ? (
                      <p className="text-[10px] text-gray-400 line-clamp-3 leading-snug">
                        {(item.components || []).map((c) => `${c.title}${c.free ? " (free)" : ""}`).join(" • ")}
                      </p>
                    ) : item.isCustomSet ? (
                      <p className="text-[10px] text-gray-400 line-clamp-2 leading-snug">
                        {(item.selectedSamples || []).map((s) => (typeof s === "string" ? s : s.title)).join(" • ")}
                      </p>
                    ) : item.size && item.size !== "Standard" ? (
                      <p className="text-[10px] text-gray-400 uppercase tracking-widest">{item.size}</p>
                    ) : null}
                    <p className="text-[10px] text-gray-400">Qty: {item.quantity}</p>
                  </div>
                  <span className="text-xs font-black text-[#1C3C85] whitespace-nowrap">
                    EGP {(item.price * item.quantity).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>

            {/* Totals */}
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <div className="flex justify-between text-xs font-bold text-gray-500 uppercase"><span>Subtotal</span><span>{subtotal.toLocaleString()} EGP</span></div>
              <div className="flex justify-between text-xs font-bold uppercase">
                <span className="text-gray-500">Shipping</span>
                {form.governorate ? (
                  <span className="text-gray-500">{currentShippingCost.toLocaleString()} EGP</span>
                ) : (
                  <span className="text-gray-400 normal-case font-medium">Select destination</span>
                )}
              </div>
              {codFee > 0 && <div className="flex justify-between text-xs font-light text-gray-400"><span>Cash on delivery fee</span><span>{codFee.toLocaleString()} EGP</span></div>}
              {promoApplied && <div className="flex justify-between text-xs font-bold text-green-600 uppercase"><span>Promo ({appliedPromo.code})</span><span>-{promoDiscountAmount.toLocaleString()} EGP</span></div>}
              {loyaltyDiscountAmount > 0 && <div className="flex justify-between text-xs font-bold text-orange-600 uppercase"><span>Loyalty Discount</span><span>-{loyaltyDiscountAmount.toLocaleString()} EGP</span></div>}
              <div className="flex justify-between text-xl font-black text-[#1C3C85] border-t pt-2 mt-2 italic tracking-tighter"><span>TOTAL</span><span>{total.toLocaleString()} EGP</span></div>
            </div>

            <button type="submit" disabled={loading} className="w-full bg-[#1C3C85] text-white py-4 rounded-full font-black uppercase tracking-widest shadow-lg hover:bg-blue-800 transition-all disabled:opacity-50">
              {loading ? "Processing..." : `Confirm Order · EGP ${total.toLocaleString()}`}
            </button>

            {formError && (
              <p className="text-red-500 text-xs font-bold text-center">{formError}</p>
            )}

            {/* Trust signals */}
            <div className="flex items-center justify-center gap-4 pt-1 text-stone-400">
              <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide"><ShieldCheck size={14} className="text-[#1C3C85]" /> Secure</span>
              <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide"><BadgeCheck size={14} className="text-[#1C3C85]" /> Authentic</span>
              <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide"><Truck size={14} className="text-[#1C3C85]" /> Fast delivery</span>
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}