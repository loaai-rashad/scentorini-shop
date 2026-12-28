import React, { useEffect, useState } from "react";
import {
  collection,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  where,
  deleteField, 
} from "firebase/firestore";
import { db } from "../firebase";
import { normalizeCode } from "../lib/promo";
import { DEFAULT_COD_FEE, normalizeCodFee } from "../lib/codFee";
import { uploadImage } from "../lib/uploadImage";
import { useNavigate } from "react-router-dom";

// Import modular components
import AdminOrders from '../components/admin/AdminOrders';     
import AdminProducts from '../components/admin/AdminProducts'; 
import AdminSamples from '../components/admin/AdminSamples';  
import AdminPromos from '../components/admin/AdminPromos';    
import AdminInsights from '../components/admin/AdminInsights'; 
import AdminCustomizableSections from '../components/admin/AdminCustomizableSections';
import AdminReviews from '../components/admin/AdminReviews';
import AdminCategories from '../components/admin/AdminCategories';
import AdminGiveaway from '../components/admin/AdminGiveaway';
import AdminBundles from '../components/admin/AdminBundles';

import AdminInventory from '../components/admin/AdminInventory';
import AdminNotifications from '../components/admin/AdminNotifications';
import AdminOutreach from '../components/admin/AdminOutreach';
import LoyalCustomers from '../components/admin/LoyalCustomers'; // Imported as you requested
import { toast, confirmDialog, Toaster, ConfirmHost } from '../components/admin/ui/notify';
import { AlertTriangle } from 'lucide-react';

export default function AdminDashboard() {
  // --- STATE ---
  const [orders, setOrders] = useState([]);
  const [promoCodes, setPromoCodes] = useState([]);
  const [products, setProducts] = useState([]);
  const [samples, setSamples] = useState([]);
  
  const [announcement, setAnnouncement] = useState({ text: '', enabled: false });
  const [heroSettings, setHeroSettings] = useState({ imageUrl: '', active: true });
  const [heroUploading, setHeroUploading] = useState(false);
  const [codFeeInput, setCodFeeInput] = useState(String(DEFAULT_COD_FEE));
  const [activeTab, setActiveTab] = useState('orders'); 
  
  const [newSample, setNewSample] = useState({ title: "", price: "", stock: "" });
  
  const [newProduct, setNewProduct] = useState({
    title: "", 
    subtitle: "", 
    price: "", 
    stock: "", 
    images: [], 
    description: "", 
    for: "", 
    inspiredBy: "", 
    sizeOptions: [], 
    discountActive: false, 
    discountType: "percent", 
    discountValue: "", 
    discountLabel: "" 
  });

  const [loading, setLoading] = useState(true);
  const [openDropdown, setOpenDropdown] = useState(null);
  const navigate = useNavigate();

  // --- Inside AdminDashboard Component ---
const [shippingRates, setShippingRates] = useState([]);
const [newRate, setNewRate] = useState({ governorate: '', price: '' });

// Fetch Shipping Rates
useEffect(() => {
  const ratesRef = collection(db, "shippingRates");
  const unsubscribe = onSnapshot(ratesRef, (snapshot) => {
    const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    // Sort A-Z for the admin too
    setShippingRates(data.sort((a, b) => a.governorate.localeCompare(b.governorate)));
  });
  return () => unsubscribe();
}, []);

// Handlers
const handleAddShippingRate = async () => {
  if (!newRate.governorate || !newRate.price) return toast.error("Fill in both fields.");
  try {
    await addDoc(collection(db, "shippingRates"), {
      governorate: newRate.governorate.trim(),
      price: parseFloat(newRate.price)
    });
    setNewRate({ governorate: '', price: '' });
    toast.success("Shipping rate added.");
  } catch (error) {
    console.error("Error adding rate:", error);
    toast.error("Failed to add shipping rate.");
  }
};

const handleDeleteShippingRate = async (id) => {
  if (!(await confirmDialog("Delete this shipping rate?"))) return;
  try {
    await deleteDoc(doc(db, "shippingRates", id));
    toast.success("Shipping rate deleted.");
  } catch (error) {
    console.error("Error deleting rate:", error);
    toast.error("Failed to delete shipping rate.");
  }
};
  const statuses = ["New", "Packed", "Shipped", "Delivered","Cancelled","Returned"];
  const statusColors = {
    New: "bg-white text-gray-800 border border-gray-300",
    Packed: "bg-yellow-200 text-yellow-800",
    Shipped: "bg-blue-200 text-blue-800",
    Delivered: "bg-green-200 text-green-800",
    Cancelled: "bg-red-100 text-red-700 border-red-200",
    Returned: "bg-gray-100 text-gray-700 border-gray-200",
  };

  useEffect(() => { 
    const isAdmin = localStorage.getItem("isAdmin") === "true";
    if (!isAdmin) navigate("/admin-login");
  }, [navigate]);

  useEffect(() => {
    const fetchSettings = async () => {
        const annRef = doc(db, "siteSettings", "announcement");
        const annSnap = await getDoc(annRef);
        if (annSnap.exists()) setAnnouncement(annSnap.data());

        const heroRef = doc(db, "siteSettings", "hero");
        const heroSnap = await getDoc(heroRef);
        if (heroSnap.exists()) setHeroSettings(heroSnap.data());

        const paymentsSnap = await getDoc(doc(db, "siteSettings", "payments"));
        if (paymentsSnap.exists()) setCodFeeInput(String(normalizeCodFee(paymentsSnap.data().codFee)));
    };
    fetchSettings();
  }, []);

  useEffect(() => {
    // Live, so usage/status changes show up without a refresh.
    const unsubscribe = onSnapshot(
      collection(db, "promocodes"),
      snapshot => setPromoCodes(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))),
      error => console.error("Error fetching promo codes:", error)
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => { 
    const ordersRef = collection(db, "orders");
    const q = query(ordersRef, orderBy("createdAt", "desc"));
    const unsubscribe = onSnapshot(
      q,
      snapshot => {
        const ordersData = snapshot.docs.map(doc => ({
          id: doc.id,
          status: doc.data().status || "New",
          ...doc.data(),
        }));
        setOrders(ordersData);
        setLoading(false);
      },
      error => {
        console.error("Error fetching orders:", error);
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => { 
    const productsRef = collection(db, "products");
    const unsubscribe = onSnapshot(productsRef, snapshot => {
      const data = snapshot.docs.map(doc => {
        const productData = doc.data();
        return { 
          id: doc.id, 
          ...productData,
          images: productData.images || (productData.image ? [productData.image] : []),
          sizeOptions: productData.sizeOptions || [] 
        };
      });
      setProducts(data);
    });
    return () => unsubscribe();
  }, []);
  
  useEffect(() => { 
    const samplesRef = collection(db, "samples");
    const unsubscribe = onSnapshot(samplesRef, snapshot => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setSamples(data);
    });
    return () => unsubscribe();
  }, []);

  const handleLogout = () => {
    localStorage.removeItem("isAdmin");
    navigate("/admin-login");
  };

  const handleSaveAnnouncement = async () => {
    try {
        const docRef = doc(db, "siteSettings", "announcement");
        await setDoc(docRef, announcement);
        toast.success("Announcement bar updated!");
    } catch (error) {
        console.error("Error saving announcement:", error);
        toast.error("Failed to save announcement.");
    }
  };

  // Compresses + uploads the hero banner to Cloudinary and stores the URL.
  const handleHeroImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setHeroUploading(true);
    try {
        const url = await uploadImage(file);
        setHeroSettings(prev => ({ ...prev, imageUrl: url }));
        toast.success("Image uploaded.");
    } catch (error) {
        console.error('Error uploading hero image:', error.message);
        toast.error('Upload failed: ' + error.message);
    } finally {
        setHeroUploading(false);
    }
  };

  const handleSaveHero = async () => {
    try {
        const docRef = doc(db, "siteSettings", "hero");
        await setDoc(docRef, heroSettings);
        toast.success("Hero banner updated!");
    } catch (error) {
        console.error("Error saving hero settings:", error);
        toast.error("Failed to save hero settings.");
    }
  };

  const handleSaveCodFee = async () => {
    const fee = Number(codFeeInput);
    if (codFeeInput === "" || !Number.isFinite(fee) || fee < 0) return toast.error("Enter a fee of 0 or more.");
    try {
        await setDoc(doc(db, "siteSettings", "payments"), { codFee: fee }, { merge: true });
        toast.success(fee > 0 ? `COD fee set to ${fee} EGP.` : "COD fee removed.");
    } catch (error) {
        console.error("Error saving COD fee:", error);
        toast.error("Failed to save COD fee.");
    }
  };

  const handleStatusChange = async (orderId, newStatus) => {
    try {
      const orderRef = doc(db, "orders", orderId);
      await updateDoc(orderRef, { status: newStatus });
      setOpenDropdown(null);
      toast.success(`Status set to ${newStatus}.`);
    } catch (error) {
      console.error("Error updating status:", error);
      toast.error("Failed to update status.");
    }
  };

  const handlePromoChange = async (orderId, promoCode) => {
    try {
      const orderRef = doc(db, "orders", orderId);
      await updateDoc(orderRef, { promoCode });
      setOpenDropdown(null);
      toast.success("Promo updated.");
    } catch (error) {
      console.error("Error updating promo code:", error);
      toast.error("Failed to update promo code.");
    }
  };

  // Confirmation is handled in AdminOrders before this is called.
  const handleDeleteOrder = async id => {
    try {
     await deleteDoc(doc(db, "orders", id));
      setOrders(prev => prev.filter(o => o.id !== id));
      toast.success("Order deleted.");
    } catch (error) {
      console.error("Failed to delete order:", error);
      toast.error("Failed to delete order. Please try again.");
    }
  };

  // Creates (no id) or updates (id) a promo. `data` is already cleaned by AdminPromos.
  // Returns true on success so the form knows to close.
  const handleSavePromo = async (data, id = null) => {
    const normalized = normalizeCode(data.code);
    if (!normalized) { toast.error("Enter a code."); return false; }
    // Orders store the code exactly as saved, so keep an older code's original casing.
    const existing = id ? promoCodes.find(p => p.id === id) : null;
    const code = existing && normalizeCode(existing.code) === normalized ? existing.code : normalized;
    const taken = promoCodes.some(p => p.id !== id && normalizeCode(p.code) === normalized);
    if (taken) { toast.error(`"${code}" already exists.`); return false; }
    try {
      if (id) {
        await updateDoc(doc(db, "promocodes", id), { ...data, code, updatedAt: new Date() });
        toast.success("Promo code updated.");
      } else {
        await addDoc(collection(db, "promocodes"), { ...data, code, active: true, createdAt: new Date() });
        toast.success("Promo code created.");
      }
      return true;
    } catch (error) {
      console.error("Error saving promo:", error);
      toast.error("Failed to save promo code.");
      return false;
    }
  };

  const togglePromoActive = async promo => {
    try {
      const promoRef = doc(db, "promocodes", promo.id);
      await updateDoc(promoRef, { active: !promo.active });
    } catch (error) {
      console.error("Error toggling promo:", error);
      toast.error("Failed to toggle promo code.");
    }
  };

  // Confirmation is handled in AdminPromos before this is called.
  const handleDeletePromo = async (id) => {
    try {
      const promoRef = doc(db, "promocodes", id);
      await deleteDoc(promoRef);
      toast.success("Promo code deleted.");
    } catch (error) {
      console.error("Error deleting promo:", error);
      toast.error("Failed to delete promo code.");
    }
  };

  // Normalises the dashboard's discount inputs before they reach Firestore
  const buildDiscountFields = (product) => ({
    discountActive: !!product.discountActive,
    discountType: product.discountType === "fixed" ? "fixed" : "percent",
    discountValue: Math.max(0, parseFloat(product.discountValue) || 0),
    discountLabel: String(product.discountLabel || "").trim()
  });

  const handleProductChange = (id, field, value) => {
    setProducts(prev =>
      prev.map(p => (p.id === id ? { ...p, [field]: value } : p))
    );
  };

  const handleSaveProduct = async id => {
    try {
      const productRef = doc(db, "products", id);
      const product = products.find(p => p.id === id);
      const imagesToSave = (product.images || []).filter(url => url && url.length > 0).map(url => url.trim()); 
      
      const cleanedSizes = (product.sizeOptions || []).map(opt => ({
        size: opt.size || "",
        price: parseFloat(opt.price) || 0
      }));

      await updateDoc(productRef, {
        title: product.title,
        subtitle: product.subtitle,
        price: parseFloat(product.price) || 0,
        stock: parseInt(product.stock) || 0,
        images: imagesToSave, 
        image: deleteField(), 
        description: product.description,
        for: product.for, 
        inspiredBy: product.inspiredBy || "", 
        sizeOptions: cleanedSizes,
        ...buildDiscountFields(product)
      });
      toast.success("Product updated!");
    } catch (error) {
      console.error("Error updating product:", error);
      toast.error("Failed to update product.");
    }
  };

  const handleAddProduct = async () => {
    if (!newProduct.title || !newProduct.for)
      return toast.error("Title and 'For' field are required.");
    try {
      const imagesToSave = (newProduct.images || []).filter(url => url && url.length > 0).map(url => url.trim()); 
      
      const cleanedSizes = (newProduct.sizeOptions || []).map(opt => ({
        size: opt.size || "",
        price: parseFloat(opt.price) || 0
      }));

      await addDoc(collection(db, "products"), {
        ...newProduct, 
        price: parseFloat(newProduct.price) || 0,
        stock: parseInt(newProduct.stock) || 0,
        images: imagesToSave, 
        sizeOptions: cleanedSizes, 
        ...buildDiscountFields(newProduct) 
      });
      
      setNewProduct({ 
        title: "", 
        subtitle: "", 
        price: "", 
        stock: "", 
        images: [], 
       description: "", 
        for: "", 
        inspiredBy: "", 
        sizeOptions: [],
        discountActive: false,
        discountType: "percent",
        discountValue: "",
        discountLabel: ""
      });
      toast.success("Product added!");
    } catch (error) {
      console.error("Error adding product:", error);
      toast.error("Failed to add product.");
    }
  };

  const handleDeleteProduct = async id => {
    if (!(await confirmDialog({ title: "Delete product", message: "This permanently removes the product.", confirmText: "Delete" }))) return;
    try {
      await deleteDoc(doc(db, "products", id));
      toast.success("Product deleted.");
    } catch (error) {
      console.error("Error deleting product:", error);
      toast.error("Failed to delete product.");
    }
  };

  const handleSampleChange = (id, field, value) => {
    setSamples(prev => prev.map(s => (s.id === id ? { ...s, [field]: value } : s)));
  };

  const handleSaveSample = async id => {
    try {
      const sampleRef = doc(db, "samples", id);
      const sample = samples.find(s => s.id === id);
      await updateDoc(sampleRef, {
        title: sample.title,
        price: parseFloat(sample.price) || 0,
        stock: parseInt(sample.stock) || 0,
      });
      toast.success("Sample updated!");
    } catch (error) {
      console.error("Error updating sample:", error);
      toast.error("Failed to update sample.");
    }
  };

  const handleAddSample = async () => {
    if (!newSample.title || !newSample.price) return toast.error("Title and price are required.");
    try {
      const q = query(collection(db, "samples"), where("title", "==", newSample.title.trim()));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) return toast.error("A sample with this title already exists.");
      await addDoc(collection(db, "samples"), {
        title: newSample.title.trim(),
        price: parseFloat(newSample.price) || 0,
        stock: parseInt(newSample.stock) || 0,
      });
      setNewSample({ title: "", price: "", stock: "" });
      toast.success("Sample added!");
    } catch (error) {
      console.error("Error adding sample:", error);
      toast.error("Failed to add sample.");
    }
  };

  const handleDeleteSample = async id => {
    if (!(await confirmDialog({ title: "Delete sample", message: "This permanently removes the sample.", confirmText: "Delete" }))) return;
    try {
      await deleteDoc(doc(db, "samples", id));
      toast.success("Sample deleted.");
    } catch (error) {
      console.error("Error deleting sample:", error);
      toast.error("Failed to delete sample.");
    }
  };
  
  const renderContent = () => {
    switch (activeTab) {
      case 'orders':
        return <AdminOrders orders={orders} promoCodes={promoCodes} statuses={statuses} statusColors={statusColors} openDropdown={openDropdown} setOpenDropdown={setOpenDropdown} handleStatusChange={handleStatusChange} handlePromoChange={handlePromoChange} handleDeleteOrder={handleDeleteOrder} />;
      case 'products':
        return (
          <>
            <AdminBundles />
            <AdminProducts products={products} newProduct={newProduct} setNewProduct={setNewProduct} handleProductChange={handleProductChange} handleSaveProduct={handleSaveProduct} handleAddProduct={handleAddProduct} handleDeleteProduct={handleDeleteProduct} />
          </>
        );
      case 'samples':
        return <AdminSamples samples={samples} newSample={newSample} setNewSample={setNewSample} handleSampleChange={handleSampleChange} handleSaveSample={handleSaveSample} handleAddSample={handleAddSample} handleDeleteSample={handleDeleteSample} />;
      case 'promos':
        return <AdminPromos promoCodes={promoCodes} orders={orders} handleSavePromo={handleSavePromo} togglePromoActive={togglePromoActive} handleDeletePromo={handleDeletePromo} />;
      case 'insights': 
        return <AdminInsights />;
      case 'sections': 
        return <AdminCustomizableSections />;
      case 'reviews': 
        return <AdminReviews />;
      case 'inventory': 
        return <AdminInventory />;
      case 'giveaway':
        return <AdminGiveaway />;
      case 'loyalty': 
        return <LoyalCustomers orders={orders} />;
      case 'whatsapp':
        return <AdminOutreach orders={orders} />;
      case 'notifications':
        return <AdminNotifications />;
      case 'settings':
  return (
    <div className="space-y-8 font-archivo">
      <AdminCategories products={products} />

      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-black uppercase text-[#1C3C85] mb-4">Site Announcement Bar</h3>
          <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Ribbon Message</label>
                <input 
                type="text" 
                value={announcement.text} 
                onChange={(e) => setAnnouncement({...announcement, text: e.target.value})}
                className="w-full p-4 border rounded-xl font-bold text-sm bg-gray-50 focus:ring-2 focus:ring-[#1C3C85] outline-none"
                placeholder="e.g. FREE SHIPPING ON ALL ORDERS"
                />
            </div>
            <div className="flex items-center gap-4 bg-gray-50 p-4 rounded-xl border border-gray-100">
                <input 
                    type="checkbox" 
                    checked={announcement.enabled} 
                    onChange={(e) => setAnnouncement({...announcement, enabled: e.target.checked})}
                    className="w-5 h-5 accent-[#1C3C85] cursor-pointer"
                />
                <span className="text-xs font-black text-gray-600 uppercase tracking-widest">Enable Announcement Ribbon</span>
            </div>
            <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 flex flex-col gap-4">
                <span className="block text-[10px] font-bold text-gray-400 uppercase">Ribbon Colors</span>
                <div className="flex flex-wrap gap-2">
                    {[
                        { name: 'Navy', bg: '#1C3C85', fg: '#FFFFFF' },
                        { name: 'Black', bg: '#111111', fg: '#FFFFFF' },
                        { name: 'Red', bg: '#C8102E', fg: '#FFFFFF' },
                        { name: 'Gold', bg: '#C9A227', fg: '#111111' },
                        { name: 'Green', bg: '#1F7A4D', fg: '#FFFFFF' },
                        { name: 'Pink', bg: '#E75480', fg: '#FFFFFF' },
                        { name: 'Cream', bg: '#F5EFE0', fg: '#1C3C85' },
                    ].map((p) => {
                        const active = (announcement.bgColor || '#1C3C85').toUpperCase() === p.bg && (announcement.textColor || '#FFFFFF').toUpperCase() === p.fg;
                        return (
                            <button
                                key={p.name}
                                type="button"
                                onClick={() => setAnnouncement({ ...announcement, bgColor: p.bg, textColor: p.fg })}
                                className={`px-3 py-2 rounded-full text-[10px] font-black uppercase tracking-widest border-2 ${active ? 'border-[#1C3C85] ring-2 ring-[#1C3C85]/30' : 'border-gray-200'}`}
                                style={{ backgroundColor: p.bg, color: p.fg }}
                            >
                                {p.name}
                            </button>
                        );
                    })}
                </div>
                <div className="flex flex-wrap gap-6">
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
                        <input
                            type="color"
                            value={announcement.bgColor || '#1C3C85'}
                            onChange={(e) => setAnnouncement({ ...announcement, bgColor: e.target.value })}
                            className="w-10 h-10 rounded cursor-pointer border border-gray-200"
                        />
                        Background
                    </label>
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
                        <input
                            type="color"
                            value={announcement.textColor || '#FFFFFF'}
                            onChange={(e) => setAnnouncement({ ...announcement, textColor: e.target.value })}
                            className="w-10 h-10 rounded cursor-pointer border border-gray-200"
                        />
                        Text
                    </label>
                </div>
                <div>
                    <span className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Preview</span>
                    <div
                        className="py-2 px-4 rounded-lg text-center text-[10px] md:text-xs font-archivo font-bold uppercase tracking-[0.2em] truncate"
                        style={{ backgroundColor: announcement.bgColor || '#1C3C85', color: announcement.textColor || '#FFFFFF' }}
                    >
                        {announcement.text || 'Your message here'}
                    </div>
                </div>
            </div>
            <button onClick={handleSaveAnnouncement} className="bg-[#1C3C85] text-white px-8 py-3 rounded-full font-black text-[10px] uppercase tracking-widest hover:bg-blue-800 transition-colors shadow-lg self-start">
                Apply Announcement
            </button>
          </div>
      </div>

      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
          <div className="flex justify-between items-center mb-6">
              <h3 className="text-lg font-black uppercase text-[#1C3C85]">Shipping Rates Manager</h3>
              <span className="bg-blue-100 text-blue-700 text-[10px] font-black px-3 py-1 rounded-full uppercase">
                {shippingRates.length} Destinations
              </span>
          </div>

          <div className="flex flex-wrap gap-4 p-4 bg-gray-50 rounded-xl mb-6 border border-gray-100">
              <div className="flex-1 min-w-[200px]">
                  <label className="block text-[9px] font-black text-gray-400 uppercase mb-1">Governorate Name</label>
                  <input 
                    type="text" 
                    placeholder="e.g. Cairo"
                    value={newRate.governorate}
                    onChange={(e) => setNewRate({...newRate, governorate: e.target.value})}
                    className="w-full p-3 border rounded-lg font-bold text-sm outline-none focus:ring-2 focus:ring-blue-200"
                  />
              </div>
              <div className="w-32">
                  <label className="block text-[9px] font-black text-gray-400 uppercase mb-1">Price (EGP)</label>
                  <input 
                    type="number" 
                    placeholder="75"
                    value={newRate.price}
                    onChange={(e) => setNewRate({...newRate, price: e.target.value})}
                    className="w-full p-3 border rounded-lg font-bold text-sm outline-none focus:ring-2 focus:ring-blue-200"
                  />
              </div>
              <div className="flex items-end">
                  <button 
                    onClick={handleAddShippingRate}
                    className="bg-[#1C3C85] text-white px-6 py-3 rounded-lg font-black text-[10px] uppercase tracking-widest hover:bg-blue-800 transition-all active:scale-95 shadow-md"
                  >
                    Add Rate
                  </button>
              </div>
          </div>

          <div className="max-h-[300px] overflow-y-auto border rounded-xl">
              <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-white shadow-sm">
                      <tr>
                          <th className="p-4 text-[10px] font-black text-gray-400 uppercase border-b">Governorate</th>
                          <th className="p-4 text-[10px] font-black text-gray-400 uppercase border-b">Price</th>
                          <th className="p-4 text-[10px] font-black text-gray-400 uppercase border-b text-right">Action</th>
                      </tr>
                  </thead>
                  <tbody>
                      {shippingRates.map((rate) => (
                          <tr key={rate.id} className="hover:bg-gray-50 border-b last:border-0 transition-colors">
                              <td className="p-4 font-bold text-gray-700">{rate.governorate}</td>
                              <td className="p-4 font-black text-[#1C3C85]">{rate.price} EGP</td>
                              <td className="p-4 text-right">
                                  <button 
                                    onClick={() => handleDeleteShippingRate(rate.id)}
                                    className="text-red-400 hover:text-red-600 font-black text-[10px] uppercase transition-colors"
                                  >
                                    Delete
                                  </button>
                              </td>
                          </tr>
                      ))}
                      {shippingRates.length === 0 && (
                        <tr>
                            <td colSpan="3" className="p-8 text-center text-gray-400 font-bold uppercase text-xs italic">
                                No rates found. Add one above.
                            </td>
                        </tr>
                      )}
                  </tbody>
              </table>
          </div>
      </div>

      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-black uppercase text-[#1C3C85] mb-4">Cash on Delivery Fee</h3>
          <div className="flex flex-wrap gap-4 items-end max-w-2xl">
              <div className="w-40">
                  <label className="block text-[9px] font-black text-gray-400 uppercase mb-1">Fee (EGP)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={codFeeInput}
                    onChange={(e) => setCodFeeInput(e.target.value)}
                    className="w-full p-3 border rounded-lg font-bold text-sm outline-none focus:ring-2 focus:ring-blue-200"
                  />
              </div>
              <button onClick={handleSaveCodFee} className="bg-[#1C3C85] text-white px-8 py-3 rounded-full font-black text-[10px] uppercase tracking-widest hover:bg-blue-800 transition-colors shadow-lg">
                  Save COD Fee
              </button>
          </div>
          <p className="text-[10px] text-gray-400 mt-2">Added to the total when a customer picks Cash on Delivery. Set 0 to turn it off.</p>
      </div>

      <div className="p-6 bg-white rounded-xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-black uppercase text-[#1C3C85] mb-4">Hero Banner Settings</h3>
          <div className="flex flex-col gap-6 max-w-2xl">
            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Hero style</label>
                <div className="grid sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Hero style">
                    {[
                      { value: "photo", title: "Photo banner", hint: "Full-screen image (upload below) — good for campaigns like Eid or Ramadan." },
                      { value: "3d", title: "3D bottle", hint: "Interactive 3D bottle that cycles Island Blush, Blue Flame and White Veil." },
                    ].map((opt) => {
                      const selected = (heroSettings.mode === "3d" ? "3d" : "photo") === opt.value;
                      return (
                        <div
                          key={opt.value}
                          role="radio"
                          aria-checked={selected}
                          tabIndex={0}
                          onClick={() => setHeroSettings({ ...heroSettings, mode: opt.value })}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHeroSettings({ ...heroSettings, mode: opt.value }); } }}
                          className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${selected ? "border-[#1C3C85] bg-[#1C3C85]/5" : "border-gray-200 hover:border-gray-300"}`}
                        >
                          <span className="block text-sm font-black text-gray-900">{opt.title}</span>
                          <span className="block text-xs text-gray-500 mt-1">{opt.hint}</span>
                          <a
                            href={`/?hero=${opt.value}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-block mt-2 text-[11px] font-bold text-[#1C3C85] underline"
                          >
                            Preview
                          </a>
                        </div>
                      );
                    })}
                </div>
                <p className="text-[10px] text-gray-400 mt-2">Press "Update Hero" below to apply. Preview opens the homepage in that style without changing anything.</p>
            </div>

            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Upload Banner Image</label>
                <label className={`inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full font-black text-[10px] uppercase tracking-widest shadow-lg cursor-pointer transition-colors ${heroUploading ? 'bg-gray-300 text-gray-500 cursor-not-allowed' : 'bg-[#1C3C85] text-white hover:bg-blue-800'}`}>
                    {heroUploading ? 'Uploading...' : 'Choose Image'}
                    <input
                    type="file"
                    accept="image/*"
                    onChange={handleHeroImageUpload}
                    disabled={heroUploading}
                    className="hidden"
                    />
                </label>
                <p className="text-[10px] text-gray-400 mt-2">Uploads to Supabase storage. You can also paste a URL manually below.</p>
            </div>

            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Banner Image URL</label>
                <input
                type="text"
                value={heroSettings.imageUrl}
                onChange={(e) => setHeroSettings({...heroSettings, imageUrl: e.target.value})}
                className="w-full p-4 border rounded-xl font-bold text-sm bg-gray-50 focus:ring-2 focus:ring-[#1C3C85] outline-none"
                placeholder="e.g. /images/hero.jpg or https://image-url.com"
                />
            </div>

            {heroSettings.imageUrl && (
                <div className="mt-2">
                    <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Image Preview</label>
                    <div className="w-full h-32 rounded-xl overflow-hidden border border-gray-200">
                        <img src={heroSettings.imageUrl} alt="Hero Preview" className="w-full h-full object-cover" />
                    </div>
                </div>
            )}

            <button onClick={handleSaveHero} className="bg-[#1C3C85] text-white px-8 py-3 rounded-full font-black text-[10px] uppercase tracking-widest hover:bg-blue-800 transition-colors shadow-lg self-start">
                Update Hero
            </button>
          </div>
      </div>
    </div>
  );
      default:
        return null;
    }
  };

  // --- REVENUE LOGIC START ---
  const totalOrders = orders.length;

  // Filter for ONLY successful orders (excluding Cancelled and Returned)
  const successfulOrders = orders.filter(o => 
    o.status !== "Cancelled" && 
    o.status !== "Returned"
  );

  // Calculate Revenue based on the successful orders list
  const totalProductRevenue = successfulOrders.reduce((sum, o) => sum + ((o.subtotal || 0) - (o.discount || 0)), 0); 
  const totalSales = successfulOrders.reduce((sum, o) => sum + (o.total || 0), 0);
  
  // Keep individual counts based on ALL orders
  const statusCounts = orders.reduce((acc, o) => {
    acc[o.status || "New"] = (acc[o.status || "New"] || 0) + 1;
    return acc;
  }, {});
  // --- REVENUE LOGIC END ---

  // --- LOW STOCK ALERT ---
  const LOW_STOCK_THRESHOLD = 5;
  const lowStockProducts = products
    .filter(p => String(p.for).toLowerCase() !== "tester")
    .filter(p => Number(p.stock) <= LOW_STOCK_THRESHOLD)
    .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));

  const fmt = (n) => `EGP ${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

  if (loading) return <div className="p-8 text-center">Loading dashboard...</div>;

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-7xl mx-auto font-archivo">
      <div className="flex justify-between items-center gap-3 mb-2">
        <h1 className="text-xl sm:text-2xl md:text-3xl font-black uppercase tracking-tight text-[#1C3C85]">Admin Dashboard</h1>
        <button onClick={handleLogout} className="flex-shrink-0 bg-red-600 text-white px-4 py-2 rounded-full text-xs font-black uppercase tracking-widest hover:bg-red-700 transition">Logout</button>
      </div>

      {/* Headline KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="p-5 bg-white shadow-sm rounded-2xl border border-gray-100">
          <h2 className="text-gray-400 text-[10px] font-black uppercase tracking-widest">Total Orders</h2>
          <p className="text-3xl font-black text-gray-900 mt-1">{totalOrders}</p>
        </div>
        <div className="p-5 bg-white shadow-sm rounded-2xl border border-gray-100 border-l-4 border-l-[#1C3C85]">
          <h2 className="text-gray-400 text-[10px] font-black uppercase tracking-widest">Product Revenue</h2>
          <p className="text-2xl md:text-3xl font-black text-[#1C3C85] mt-1">{fmt(totalProductRevenue)}</p>
        </div>
        <div className="p-5 bg-white shadow-sm rounded-2xl border border-gray-100 border-l-4 border-l-emerald-500 col-span-2 lg:col-span-1">
          <h2 className="text-gray-400 text-[10px] font-black uppercase tracking-widest">Total Sales</h2>
          <p className="text-2xl md:text-3xl font-black text-emerald-600 mt-1">{fmt(totalSales)}</p>
        </div>
      </div>

      {/* Status counts */}
      <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
        {statuses.map(status => (
          <div key={status} className={`p-3 rounded-xl text-center ${statusColors[status]}`}>
            <h2 className="text-[9px] font-black uppercase tracking-wide opacity-70">{status}</h2>
            <p className="text-xl font-black">{statusCounts[status] || 0}</p>
          </div>
        ))}
      </div>

      {/* Low-stock alert widget */}
      {lowStockProducts.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-tight text-amber-700">
              <AlertTriangle className="w-4 h-4" />
              Low Stock — {lowStockProducts.length} product{lowStockProducts.length > 1 ? "s" : ""}
            </h3>
            <button onClick={() => setActiveTab("products")} className="text-[10px] font-black uppercase tracking-widest text-amber-700 underline underline-offset-2">
              Manage
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {lowStockProducts.slice(0, 12).map(p => (
              <span key={p.id} className="flex items-center gap-1.5 bg-white border border-amber-200 rounded-full px-3 py-1 text-xs font-bold text-gray-700">
                {p.title}
                <span className={`font-black ${Number(p.stock) <= 0 ? "text-red-600" : "text-amber-600"}`}>
                  {Number(p.stock) <= 0 ? "OUT" : p.stock}
                </span>
              </span>
            ))}
            {lowStockProducts.length > 12 && (
              <span className="text-xs font-bold text-amber-600 self-center">+{lowStockProducts.length - 12} more</span>
            )}
          </div>
        </div>
      )}

      {/* Wrapped pills at every size so all tabs stay visible as more are added. */}
      <div>
        <nav className="flex flex-wrap gap-2">
          {[
            { id: 'orders', name: 'Orders' },
            { id: 'products', name: 'Products' },
            { id: 'samples', name: 'Samples' },
            { id: 'promos', name: 'Promo Codes' },
            { id: 'insights', name: 'Insights' }, 
            { id: 'sections', name: 'Custom Sections' }, 
            { id: 'reviews', name: 'Reviews' },
            { id: 'inventory', name: 'Drop Expenses' },
            { id: 'loyalty', name: 'Loyalty' }, 
            { id: 'whatsapp', name: 'WhatsApp' },
            { id: 'notifications', name: 'Notifications' },
            { id: 'giveaway', name: 'Giveaway' },
            { id: 'settings', name: 'Site Settings' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`whitespace-nowrap font-bold uppercase tracking-tight transition-colors px-3 py-1.5 rounded-full text-[11px] border ${activeTab === tab.id ? 'bg-[#1C3C85] text-white border-[#1C3C85]' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300 hover:text-gray-700'}`}
            >
              {tab.name}
            </button>
          ))}
        </nav>
      </div>
      
      <div className="mt-6">{renderContent()}</div>

      {/* Toast + confirm hosts for the whole admin area */}
      <Toaster />
      <ConfirmHost />
    </div>
  );
}