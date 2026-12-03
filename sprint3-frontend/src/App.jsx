import { createContext, useContext, useEffect, useState } from "react";
import { Routes, Route, Link, NavLink, useNavigate, useLocation, useParams, Navigate } from "react-router-dom";

const airports = [
  { code: "YYZ", city: "Toronto" }, { code: "YVR", city: "Vancouver" },
  { code: "YUL", city: "Montreal" }, { code: "YYC", city: "Calgary" },
  { code: "JFK", city: "New York" }, { code: "LAX", city: "Los Angeles" },
  { code: "LHR", city: "London" }, { code: "CDG", city: "Paris" },
  { code: "NRT", city: "Tokyo" }, { code: "DXB", city: "Dubai" },
];
const API_BASE = import.meta.env.VITE_API_URL || "";
const formatLocalDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const today = () => formatLocalDate(new Date());
const defaultFlightDate = () => { const date = new Date(); date.setDate(date.getDate() + 7); return formatLocalDate(date); };

async function apiRequest(path, { method = "GET", body, token } = {}) {
  const authToken = token || localStorage.getItem("gf_token");
  const response = await fetch(`${API_BASE}/api${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

// Downloads a file from the API (needs the login token, so a plain link would not work).
async function downloadFile(path, fallbackName = "download.csv") {
  const authToken = localStorage.getItem("gf_token");
  const response = await fetch(`${API_BASE}/api${path}`, { headers: authToken ? { Authorization: `Bearer ${authToken}` } : {} });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Download failed (${response.status})`);
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  URL.revokeObjectURL(url);
}

function mapApiBooking(b) {
  const departure = new Date(b.flight.departureDatetime);
  const arrival = new Date(b.flight.arrivalDatetime);
  return {
    id: b.bookingReference,
    bookingId: b.bookingId,
    status: b.status,
    bookedAt: b.bookedAt,
    search: { date: departure.toISOString().slice(0, 10), passengers: 1 },
    flight: {
      id: b.flight.flightId,
      from: b.flight.departureCity,
      to: b.flight.arrivalCity,
      departure: departure.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      arrival: arrival.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      departureDatetime: b.flight.departureDatetime,
      arrivalDatetime: b.flight.arrivalDatetime,
      airline: b.flight.airline,
      flightNumber: b.flight.flightNumber,
    },
    seats: b.seat?.seatNumber ? [b.seat.seatNumber] : [],
    total: Number(b.pricing?.total || 0),
    passenger: {
      firstName: b.passengerFirstName || "",
      lastName: b.passengerLastName || "",
      email: b.passengerEmail || "",
    },
    accessibilityNotes: b.accessibilityNotes || "",
    payment: b.payment || null,
    charges: b.pricing?.charges || [],
    balanceDue: b.pricing?.balanceDue ?? null,
    checkInStatus: b.checkInStatus || "Not checked in",
    refundAmount: b.refundAmount ?? null,
  };
}

function mapApiFlight(f) {
  const departure = new Date(f.departureDatetime);
  const arrival = new Date(f.arrivalDatetime);
  const durationMinutes = Math.max(0, Math.round((arrival - departure) / 60000));
  return {
    id: f.flightId,
    flightNumber: f.flightNumber,
    from: f.departureCity,
    to: f.arrivalCity,
    departure: departure.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    arrival: arrival.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    departureDatetime: f.departureDatetime,
    arrivalDatetime: f.arrivalDatetime,
    date: departure.toISOString().slice(0, 10),
    airline: f.airline,
    duration: `${Math.floor(durationMinutes / 60)}h ${durationMinutes % 60}m`,
    price: Number(f.basePrice),
    availableSeats: Number(f.availableSeats || 0),
  };
}

function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(Boolean(localStorage.getItem("gf_token")));
  const [bookings, setBookings] = useState([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [draft, setDraft] = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem("gf_token"));

  useEffect(() => {
    let active = true;
    if (!token) {
      setAuthLoading(false);
      setUser(null);
      return undefined;
    }
    apiRequest("/auth/me", { token })
      .then(({ user: currentUser }) => {
        if (active) setUser({ ...currentUser, name: [currentUser.firstName, currentUser.lastName].filter(Boolean).join(" ") });
      })
      .catch(() => {
        localStorage.removeItem("gf_token");
        if (active) { setToken(null); setUser(null); }
      })
      .finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, [token]);

  const refreshBookings = async () => {
    if (!token) return;
    setBookingsLoading(true);
    setBookingError("");
    try {
      const data = await apiRequest("/bookings?view=all", { token });
      setBookings((data.bookings || []).map(mapApiBooking));
    } catch (error) {
      setBookingError(error.message);
      setBookings([]);
    } finally {
      setBookingsLoading(false);
    }
  };

  useEffect(() => {
    if (user && token) refreshBookings();
    else setBookings([]);
  }, [user, token]);

  const auth = {
    user,
    loading: authLoading,
    login: async ({ email, password }) => {
      try {
        const data = await apiRequest("/auth/login", { method: "POST", body: { email, password } });
        localStorage.setItem("gf_token", data.token);
        setToken(data.token);
        setUser({ ...data.user, name: [data.user.firstName, data.user.lastName].filter(Boolean).join(" ") });
        return data.user.role;
      } catch (error) { return error.message; }
    },
    register: async ({ name, email, password, dateOfBirth }) => {
      const parts = name.trim().split(/\s+/);
      const firstName = parts.shift() || "";
      const lastName = parts.join(" ") || firstName;
      try {
        const data = await apiRequest("/auth/register", { method: "POST", body: { firstName, lastName, email, password, dateOfBirth } });
        localStorage.setItem("gf_token", data.token);
        setToken(data.token);
        setUser({ ...data.user, name: [data.user.firstName, data.user.lastName].filter(Boolean).join(" ") });
        return data.user.role;
      } catch (error) { return error.message; }
    },
    // UI-03: opt out of (or back into) automatic deletion of old bookings
    setAutoDelete: async (autoDeleteEnabled) => {
      const data = await apiRequest("/auth/me/preferences", { method: "PATCH", body: { autoDeleteEnabled }, token });
      setUser({ ...data.user, name: [data.user.firstName, data.user.lastName].filter(Boolean).join(" ") });
    },
    logout: () => {
      localStorage.removeItem("gf_token");
      setToken(null); setUser(null); setBookings([]); setDraft(null);
    },
  };

  const booking = {
    bookings, bookingsLoading, bookingError, refreshBookings, draft, setDraft,
    cancel: async (id) => {
      const selected = bookings.find((item) => item.id === id);
      if (!selected) throw new Error("Booking not found");
      await apiRequest(`/bookings/${selected.bookingId}/cancel`, { method: "POST", token });
      await refreshBookings();
    },
    update: async (id, changes) => {
      const selected = bookings.find((item) => item.id === id);
      if (!selected) throw new Error("Booking not found");
      await apiRequest(`/bookings/${selected.bookingId}/accessibility`, {
        method: "PATCH", body: { accessibilityNotes: changes.accessibilityNotes }, token,
      });
      await refreshBookings();
    },
    // UI-05 / UI-03: change the seat on an existing booking; the price is recalculated by the server
    changeSeat: async (id, seatId) => {
      const selected = bookings.find((item) => item.id === id);
      if (!selected) throw new Error("Booking not found");
      const data = await apiRequest(`/bookings/${selected.bookingId}/seat`, { method: "PUT", body: { seatId }, token });
      await refreshBookings();
      return mapApiBooking(data.booking);
    },
    create: async ({ flightId, seatId, accessibilityNotes, accompanyBookingReference, paymentDetails }) => {
      const data = await apiRequest("/bookings", {
        method: "POST", token,
        body: { flightId, seatId, accessibilityNotes, accompanyBookingReference, paymentDetails },
      });
      await refreshBookings();
      return mapApiBooking(data.booking);
    },
  };

  if (authLoading) return <div className="auth-page"><p className="muted">Checking your session…</p></div>;
  return <AppContext.Provider value={{ auth, booking }}><Shell /></AppContext.Provider>;
}

const AppContext = createContext(null);
const useApp = () => useContext(AppContext);

function Shell() {
  const { auth } = useApp();
  const nav = useNavigate();
  const staff = auth.user?.role === "Staff";
  return <div className="app">
    <header className="navbar">
      <Link className="brand" to="/">✦ GoldenFlights</Link>
      <nav>
        {!staff && <NavLink to="/">Explore</NavLink>}
        {auth.user && (staff ? <><NavLink to="/staff" end>Staff dashboard</NavLink><NavLink to="/staff/passengers">Passenger list</NavLink><NavLink to="/staff/flights">Manage flights</NavLink><NavLink to="/staff/routes">Popular routes</NavLink></> : <NavLink to="/my-bookings">My bookings</NavLink>)}
        {auth.user ? <><span className="greeting">{staff ? "Staff view · " : "Hi, "}{auth.user.name.split(" ")[0]}</span><button className="btn small outline" onClick={() => { auth.logout(); nav("/"); }}>Log out</button></> : <><NavLink to="/login">Login</NavLink><Link className="btn small" to="/register">Create account</Link></>}
      </nav>
    </header>
    <Routes>
      <Route path="/" element={staff ? <Navigate to="/staff" replace /> : <Home />} />
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route path="/search" element={<Guard><PassengerGuard><Search /></PassengerGuard></Guard>} />
      <Route path="/results" element={<Guard><PassengerGuard><Results /></PassengerGuard></Guard>} />
      <Route path="/seats" element={<Guard><PassengerGuard><Seats /></PassengerGuard></Guard>} />
      <Route path="/passenger" element={<Guard><PassengerGuard><Passenger /></PassengerGuard></Guard>} />
      <Route path="/review" element={<Guard><PassengerGuard><Review /></PassengerGuard></Guard>} />
      <Route path="/confirmed" element={<Guard><PassengerGuard><Confirmed /></PassengerGuard></Guard>} />
      <Route path="/cancellation-policy/:bookingId" element={<Guard><PassengerGuard><CancellationPolicyPage /></PassengerGuard></Guard>} />
      <Route path="/my-bookings" element={<Guard><PassengerGuard><MyBookings /></PassengerGuard></Guard>} />
      <Route path="/receipt/:bookingId" element={<Guard><PassengerGuard><ReceiptPage /></PassengerGuard></Guard>} />
      <Route path="/staff" element={<Guard><StaffGuard><StaffDashboard /></StaffGuard></Guard>} />
      <Route path="/staff/passengers" element={<Guard><StaffGuard><PassengerList /></StaffGuard></Guard>} />
      <Route path="/staff/flights" element={<Guard><StaffGuard><ManageFlights /></StaffGuard></Guard>} />
      <Route path="/staff/routes" element={<Guard><StaffGuard><PopularRoutes /></StaffGuard></Guard>} />
      <Route path="*" element={<Empty title="Page not found"><Link className="btn" to="/">Go home</Link></Empty>} />
    </Routes>
    <footer>© {new Date().getFullYear()} GoldenFlights · Airline reservation portal</footer>
  </div>;
}

function Guard({ children }) {
  const { auth } = useApp(); const loc = useLocation();
  return auth.user ? children : <Navigate to="/login" replace state={{ from: loc.pathname }} />;
}
function StaffGuard({ children }) { const { auth } = useApp(); return auth.user?.role === "Staff" ? children : <Navigate to="/my-bookings" replace />; }
function PassengerGuard({ children }) { const { auth } = useApp(); return auth.user?.role === "Staff" ? <Navigate to="/staff" replace /> : children; }

function Home() {
  return <main><section className="hero"><div className="hero-copy"><span className="eyebrow">YOUR NEXT ADVENTURE AWAITS</span><h1>The world is closer than <em>you think.</em></h1><p>Find your next destination, compare flights, and make every journey memorable.</p><Link className="btn large" to="/search">Explore flights →</Link></div><div className="hero-art"><div className="sun" /><div className="plane">✈</div><div className="art-label">GO BEYOND<br /><b>THE ORDINARY</b></div></div></section><section className="features"><div><b>✦ Thoughtful journeys</b><span>Find a flight that fits your plans.</span></div><div><b>◎ Simple booking</b><span>Choose your seats with ease.</span></div><div><b>♡ Your trips, together</b><span>Keep your bookings in one place.</span></div></section></main>;
}

function AuthPage({ mode }) {
  const { auth } = useApp(); const nav = useNavigate(); const loc = useLocation(); const reg = mode === "register";
  const [form, setForm] = useState({name: "", email: "", password: "", dateOfBirth: ""});
  const [error, setError] = useState(""); const [submitting, setSubmitting] = useState(false);
  async function submit(event) {
    event.preventDefault(); setError("");
    if (reg && form.password.length < 8) { setError("Use at least 8 characters for your password."); return; }
    setSubmitting(true); const result = reg ? await auth.register(form) : await auth.login(form); setSubmitting(false);
    if (result !== "Passenger" && result !== "Staff") setError(result);
    else nav(reg ? "/search" : (loc.state?.from || (result === "Staff" ? "/staff" : "/search")), { replace: true });
  }
  return <main className="auth-page"><section className="auth-card"><span className="eyebrow">✦ GOLDENFLIGHTS</span><h1>{reg ? "Create your account" : "Welcome back"}</h1><p className="muted">{reg ? "A world of possibilities starts here" : "Sign in with your GoldenFlights account"}</p><form className="form" onSubmit={submit}>{reg && <Field label="Full name" value={form.name} set={(v) => setForm({ ...form, name: v })} />}{reg && (<Field label="Date of birth" type="date" value={form.dateOfBirth} set={(v) => setForm({ ...form, dateOfBirth: v })} max={today()} min="1900-01-01"/>)}<Field label="Email address" type="email" value={form.email} set={(v) => setForm({ ...form, email: v })} /><Field label="Password" type="password" value={form.password} set={(v) => setForm({ ...form, password: v })} />{error && <p className="error">{error}</p>}<button className="btn full" disabled={submitting}>{submitting ? "Please wait…" : reg ? "Create account" : "Log in"}</button><p className="form-foot">{reg ? "Already registered?" : "New to GoldenFlights?"} <Link to={reg ? "/login" : "/register"}>{reg ? "Log in" : "Create an account"}</Link></p></form></section></main>;
}

function Field({ label, type = "text", value, set, ...props }) {
  return <label className="field"><span>{label}</span><input type={type} value={value} onChange={(event) => set(event.target.value)} required {...props} /></label>;
}
function FieldSelect({ label, value, set }) {
  return <label className="field"><span>{label}</span><select value={value} onChange={(event) => set(event.target.value)}>{airports.map((airport) => <option key={airport.code} value={airport.city}>{airport.city} ({airport.code})</option>)}</select></label>;
}
function Heading({ eyebrow, title, text }) { return <div className="heading"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{text}</p></div>; }
function Progress({ step }) { return <div className="progress">{["Flight", "Seats", "Passenger", "Review"].map((name, index) => <div className={index <= step ? "active" : ""} key={name}><span>{index + 1}</span><small>{name}</small></div>)}</div>; }
function Empty({ title, children }) { return <main className="empty"><h2>{title}</h2>{children}</main>; }

function Search() {
  const { booking } = useApp(); const nav = useNavigate();
  const [form, setForm] = useState({ from: "Toronto", to: "Vancouver", date: defaultFlightDate() }); const [error, setError] = useState("");
  function submit(event) {
    event.preventDefault(); setError("");
    if (form.from === form.to) { setError("Choose two different destinations."); return; }
    booking.setDraft({ search: form, flight: null, seats: [], passenger: { accessibilityNotes: "" } });
    nav("/results");
  }
  return <main className="page"><Heading eyebrow="LET'S GET YOU THERE" title="Where to next?" text="Search the live flights stored in the GoldenFlights database." /><form className="search-panel" onSubmit={submit}><FieldSelect label="From" value={form.from} set={(v) => setForm({ ...form, from: v })} /><button type="button" className="swap" onClick={() => setForm({ ...form, from: form.to, to: form.from })}>⇄</button><FieldSelect label="To" value={form.to} set={(v) => setForm({ ...form, to: v })} /><label className="field"><span>Departure date</span><input type="date" min={today()} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} required /></label><div className="field"><span>Passengers</span><div className="static-field">1 passenger</div></div><button className="btn full search-submit">Search flights →</button>{error && <p className="error">{error}</p>}</form><p className="note">Live database search · One passenger per booking · Prices shown in CAD</p></main>;
}

function Results() {
  const { booking } = useApp(); const nav = useNavigate(); const draft = booking.draft;
  const [flights, setFlights] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!draft?.search) { setLoading(false); return undefined; }
    const params = new URLSearchParams({ departureCity: draft.search.from, arrivalCity: draft.search.to, date: draft.search.date, sort: "departure" });
    setLoading(true); setError("");
    apiRequest(`/flights?${params.toString()}`).then((data) => { if (active) setFlights((data.flights || []).map(mapApiFlight)); })
      .catch((err) => { if (active) { setFlights([]); setError(err.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [draft?.search?.from, draft?.search?.to, draft?.search?.date]);
  if (!draft?.search) return <Empty title="Start with a flight search"><Link className="btn" to="/search">Search flights</Link></Empty>;
  return <main className="page"><Heading eyebrow="YOUR OPTIONS" title="Available flights" text={`${draft.search.from} → ${draft.search.to} · ${draft.search.date}`} />{error && <p className="error">{error}</p>}{loading ? <p className="muted">Searching available flights…</p> : flights.length ? <div className="list">{flights.map((flight) => <article className="flight-card" key={flight.id}><div className="mark">✦</div><div className="flight-info"><span className="muted">{flight.airline} · {flight.flightNumber}</span><div className="flight-route"><div><b>{flight.departure}</b><small>{flight.from}</small></div><div className="duration"><small>{flight.duration}</small><i /><small>Non-stop</small></div><div><b>{flight.arrival}</b><small>{flight.to}</small></div></div><small className="muted">{flight.availableSeats} seats available</small></div><div className="price"><b>${flight.price.toFixed(2)}</b><small>CAD / person</small><button className="btn" disabled={flight.availableSeats < 1} onClick={() => { booking.setDraft({ ...draft, flight, seats: [], passenger: { accessibilityNotes: "" } }); nav("/seats"); }}>Select</button></div></article>)}</div> : <Empty title="No flights found"><p>No scheduled flights match those cities and date in the database.</p><Link className="btn" to="/search">Change search</Link></Empty>}</main>;
}

function Seats() {
  const { booking } = useApp(); const nav = useNavigate(); const draft = booking.draft;
  const [seats, setSeats] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!draft?.flight?.id) { setLoading(false); return undefined; }
    setLoading(true); setError("");
    apiRequest(`/flights/${draft.flight.id}/seats`).then((data) => { if (active) setSeats(data.seats || []); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [draft?.flight?.id]);
  if (!draft?.flight) return <Empty title="Select a flight first"><Link className="btn" to="/search">Search flights</Link></Empty>;
  const rows = [...new Set(seats.map((seat) => seat.seatNumber.match(/^\d+/)?.[0]).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
  function toggle(seat) {const selected = draft.seats || []; booking.setDraft({...draft, seats: selected.some((item) => item.seatId === seat.seatId)
      ? []
      : [{
          seatId: seat.seatId,
          seatNumber: seat.seatNumber,
          seatClass: seat.seatClass,
          seatFee: seat.seatFee
        }]
    });
  }
  const chosen = draft.seats?.[0];
  return <main className="page"><Progress step={1} /><Heading eyebrow="MAKE IT YOURS" title="Choose your seat" text={`Select one available seat for ${draft.flight.from} → ${draft.flight.to}.`} />{error && <p className="error">{error}</p>}<div className="seat-layout"><section className="panel"><div className="legend"><span>🟩 Available</span><span>🟦 Selected</span><span>⬜ Unavailable</span></div>{loading ? <p className="muted">Loading seat map…</p> : <div className="seatmap">{rows.map((row) => <div className="seatrow" key={row}><small>{row}</small>{[...new Set(seats.filter((seat) => seat.seatNumber.match(/^\d+/)?.[0] === row).map((seat) => seat.seatNumber.slice(String(row).length)))].sort().map((letter, index) => { const seat = seats.find((item) => item.seatNumber === `${row}${letter}`); const selected = chosen?.seatId === seat.seatId; return <button type="button" key={seat.seatId} disabled={!seat.available} className={`seat ${!seat.available ? "occupied" : selected ? "chosen" : ""} ${index === 3 ? "aisle" : ""}`} onClick={() => toggle(seat)} title={`${seat.seatNumber} · ${seat.seatClass}`}>{letter}</button>; })}</div>)}</div>}</section><aside className="panel"><h3>Your selection</h3><p>{chosen?.seatNumber || "No seat selected yet"}</p><p className="muted">{chosen ? `${chosen.seatClass} · $${Number(chosen.seatFee).toFixed(2)} seat fee` : "Choose one seat to continue."}</p><button className="btn full" disabled={!chosen || loading} onClick={() => nav("/passenger")}>Continue</button><button className="text-btn" onClick={() => nav("/results")}>← Back to flights</button></aside></div></main>;
}

function Passenger() {
  const { auth, booking } = useApp(); const nav = useNavigate(); const draft = booking.draft;
  const [accompanyRef, setAccompanyRef] = useState(draft?.passenger?.accompanyBookingReference || "");
  const [notes, setNotes] = useState(draft?.passenger?.accessibilityNotes || "");
  if (!draft?.flight || !draft.seats?.length) return <Empty title="Complete your flight and seat selection first"><Link className="btn" to="/search">Start again</Link></Empty>;
  function submit(event) {event.preventDefault(); booking.setDraft({...draft, passenger: {accessibilityNotes: notes, accompanyBookingReference: accompanyRef.trim()}}); nav("/review");} 
  return <main className="page narrow"><Progress step={2} /><Heading eyebrow="ALMOST THERE" title="Passenger details" text="Confirm the passenger account used for this booking." /><form className="panel form" onSubmit={submit}><div className="account-summary"><b>{auth.user.name}</b><span>{auth.user.email}</span></div><Field label="Accompanying passenger's booking reference (optional)" value={accompanyRef} set={setAccompanyRef} required={false} placeholder="Enter booking reference"/><small className="helper">If you are travelling with an accompanying adult, enter their booking reference for the same flight. Leave blank if travelling alone.</small><label className="field"><span>Accessibility notes <small className="optional">(optional)</small></span><textarea rows="4" maxLength="1000" placeholder="Share any assistance or accessibility arrangements you'd like our team to know about." value={notes} onChange={(event) => setNotes(event.target.value)} /><small className="helper">These notes will be saved with your booking and shown to authorized staff. Only include details relevant to your travel arrangements.</small></label><button className="btn full">Continue to review</button></form></main>;
}

function detectCardBrand(digits) {
  if (/^4/.test(digits)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
  if (/^3[47]/.test(digits)) return "American Express";
  if (/^6(?:011|5)/.test(digits)) return "Discover";
  return "Other";
}

function Review() {
  const { booking } = useApp(); const nav = useNavigate(); const draft = booking.draft;
  const [quote, setQuote] = useState(null); const [quoteError, setQuoteError] = useState("");
  const [card, setCard] = useState({ name: "", number: "", expiry: "", cvv: "" });
  const [submitting, setSubmitting] = useState(false); const [error, setError] = useState("");
  const selectedSeat = draft?.seats?.[0];
  useEffect(() => {
    let active = true;
    if (!draft?.flight?.id || !selectedSeat?.seatId) return undefined;
    apiRequest(`/flights/${draft.flight.id}/quote?seatId=${selectedSeat.seatId}`)
      .then((data) => { if (active) setQuote(data); })
      .catch((err) => { if (active) setQuoteError(err.message); });
    return () => { active = false; };
  }, [draft?.flight?.id, selectedSeat?.seatId]);
  if (!draft?.flight || !draft?.passenger || !selectedSeat) return <Empty title="Your booking details are incomplete"><Link className="btn" to="/search">Start a booking</Link></Empty>;

  async function submit(event) {
    event.preventDefault(); setError(""); setSubmitting(true);
    const digits = card.number.replace(/\D/g, "");
    try {
      const created = await booking.create({
        flightId: draft.flight.id,
        seatId: selectedSeat.seatId,
        accompanyBookingReference: draft.passenger.accompanyBookingReference || null,
        accessibilityNotes: draft.passenger.accessibilityNotes || "",
        // Only non-sensitive display metadata is sent. Full PAN, expiry and CVV stay in this form.
        paymentDetails: {
          cardholderName: card.name.trim(),
          cardBrand: detectCardBrand(digits),
          cardLastFour: digits.slice(-4),
        },
      });
      booking.setDraft(null);
      nav("/confirmed", { replace: true, state: { booking: created } });
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  return <main className="page narrow"><Progress step={3} /><Heading eyebrow="FINAL CHECK" title="Review and confirm" text="Review your itinerary and enter your card details to complete the demo booking." />
    <section className="panel review"><h3>Flight</h3><div className="review-route"><b>{draft.flight.from}</b> → <b>{draft.flight.to}</b></div><p>{draft.flight.airline} · {draft.flight.flightNumber} · {draft.flight.departure}–{draft.flight.arrival}</p><p>{draft.flight.date} · 1 passenger</p><hr /><h3>Passenger</h3><p>Seat: {selectedSeat.seatNumber}</p>{draft.passenger.accessibilityNotes && <><hr /><h3>Accessibility notes</h3><p>{draft.passenger.accessibilityNotes}</p></>}
      <hr /><h3>Price breakdown</h3>{quoteError && <p className="error">{quoteError}</p>}{quote ? <>{quote.charges.map((charge) => <div className="charge-row" key={charge.chargeType}><span>{charge.description}</span><b>${Number(charge.amount).toFixed(2)}</b></div>)}<div className="total"><span>Total (CAD)</span><b>${Number(quote.total).toFixed(2)}</b></div></> : <p className="muted">Calculating total…</p>}
    </section>
    {quote && <section className="panel"><CancellationTerms policy={quote.cancellationPolicy} estimate={quote.ifCancelledNow} prospective /></section>}
    <form className="panel form payment-form" onSubmit={submit}>
      <div><span className="eyebrow">DEMO CHECKOUT</span><h2>Card details</h2><p className="payment-warning">Simulation only — no payment is processed. To test a declined payment, use a card number ending in 0002.</p></div>
      <Field label="Name on card" value={card.name} set={(v) => setCard({ ...card, name: v })} autoComplete="cc-name" maxLength={120} />
      <label className="field"><span>Card number</span><input value={card.number} onChange={(event) => setCard({ ...card, number: event.target.value.replace(/[^\d ]/g, "").slice(0, 23) })} inputMode="numeric" autoComplete="cc-number" placeholder="Enter card number" minLength={12} maxLength={23} pattern="[0-9 ]{12,23}" required /></label>
      <div className="two-col"><label className="field"><span>Expiry (MM/YY)</span><input value={card.expiry} onChange={(event) => setCard({ ...card, expiry: event.target.value.slice(0, 5) })} inputMode="numeric" autoComplete="cc-exp" placeholder="MM/YY" pattern="[0-9]{2}/[0-9]{2}" required /></label><label className="field"><span>Security code</span><input type="password" value={card.cvv} onChange={(event) => setCard({ ...card, cvv: event.target.value.replace(/\D/g, "").slice(0, 4) })} inputMode="numeric" autoComplete="cc-csc" placeholder="CVV" minLength={3} maxLength={4} pattern="[0-9]{3,4}" required /></label></div>
      {error && <p className="error">{error}</p>}
      <button className="btn full" disabled={submitting || !quote?.cancellationPolicy}>{submitting ? "Saving booking…" : `Confirm demo booking${quote ? ` · $${Number(quote.total).toFixed(2)}` : ""}`}</button>
      <p className="note">This is a mock checkout for a project demonstration. The backend records a simulated payment status and receipt only.</p>
    </form>
  </main>;
}

// UI-07: display the live policy returned by the backend.
function CancellationTerms({ policy, estimate, prospective = false, canCancel = true, reason }) {
  const money = value => `$${Number(value).toFixed(2)} CAD`;
  const date = value => new Date(value).toLocaleString();
  if (!policy) return <p className="error">Cancellation policy is unavailable.</p>;
  return <div className="form">
    <h3>Cancellation policy</h3>
    <p className="muted">Deadlines are shown in your local time. The applicable tier depends on when you cancel.</p>
    {policy.tiers?.length ? <div className="table-wrap"><table className="pax-table"><thead><tr><th>Minimum notice</th><th>Cancel by</th><th>Fee</th><th>Refund percentage</th></tr></thead><tbody>{policy.tiers.map(tier => <tr key={tier.policyId}><td>{tier.minHoursBeforeDeparture} hours</td><td>{date(tier.cancelBy)}</td><td>{money(tier.feeAmount)}</td><td>{tier.refundPercent}%</td></tr>)}</tbody></table></div> : <p>No refund tiers are available. No refund applies.</p>}
    {policy.nonRefundableAfter && <p>Non-refundable after {date(policy.nonRefundableAfter)}.</p>}
    <p>{policy.refundRule}</p>
    {!canCancel ? <p className="note">{reason || "This booking cannot be cancelled."}</p> : estimate && <div className="account-summary">
      <b>{prospective ? "Estimated refund if booked and cancelled now" : "If you cancel now"}</b>
      <span>Refund eligible: {estimate.eligibleForRefund ? "Yes" : "No"}</span>
      <span>Cancellation fee: {money(estimate.feeAmount)}</span>
      <span>Refund percentage: {estimate.refundPercent}%</span>
      <span>Estimated refund: {money(estimate.refundAmount)}</span>
      {estimate.termsEndAt && <span>Current terms end: {date(estimate.termsEndAt)}</span>}
    </div>}
    <p className="note">Refunds depend on the amount paid and the policy applicable at cancellation. Payments and refunds are simulated.</p>
  </div>;
}

function CancellationPolicyPage() {
  const { bookingId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setData(null); setError("");
    apiRequest(`/bookings/${bookingId}/cancellation-quote`)
      .then(result => { if (active) setData(result); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [bookingId]);
  return <main className="page narrow">
    <Heading eyebrow="YOUR TRAVEL JOURNAL" title="Cancellation policy" text={data ? `Booking ${data.bookingReference}` : "Review cancellation deadlines, fees and refund eligibility."} />
    <Link className="text-btn" to="/my-bookings">← Back to my bookings</Link>
    {error ? <p className="error">{error}</p> : !data ? <p className="muted">Loading cancellation policy…</p> : <section className="panel"><CancellationTerms policy={data.cancellationPolicy} estimate={data.ifCancelledNow} canCancel={data.canCancel} reason={data.reason} /></section>}
  </main>;
}

function ReceiptPage() {
  const { bookingId } = useParams();
  const [item, setItem] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setItem(null);
    setError("");

    apiRequest(`/bookings/${encodeURIComponent(bookingId)}`)
      .then(({ booking }) => {
        if (active) setItem(mapApiBooking(booking));
      })
      .catch(err => {
        if (active) setError(err.message);
      });

    return () => { active = false; };
  }, [bookingId]);

  const payment = item?.payment;
  const money = amount => `$${Number(amount).toFixed(2)} CAD`;

  return (
    <main className="page narrow">
      <style>{`
        @media print {
          body * {
            visibility: hidden;
          }

          #payment-receipt, #payment-receipt * {
            visibility: visible;
          }

          #payment-receipt {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            box-sizing: border-box;
          }
        }
      `}</style>

      <Link className="text-btn" to="/my-bookings">
        ← Back to my bookings
      </Link>

      {error ? (
        <p className="error">{error}</p>
      ) : !item ? (
        <p className="muted">Loading receipt…</p>
      ) : payment?.status !== "Paid" || !payment.receiptNumber ? (
        <p>No paid receipt is available for this booking.</p>
      ) : (
        <>
          <section className="panel review" id="payment-receipt">
            <span className="eyebrow">✦ GOLDENFLIGHTS</span>
            <h1>Payment receipt</h1>

            <p>Receipt: <b>{payment.receiptNumber}</b></p>
            <p>Booking reference: {item.id}</p>
            <p>
              Payment date: {payment.paidAt
                ? new Date(payment.paidAt).toLocaleString()
                : "Not available"}
            </p>
            <p>Payment status: {payment.status}</p>

            <hr />

            <h3>Current booking details</h3>

            <p>
              {item.passenger.firstName} {item.passenger.lastName}
            </p>
            <p>{item.flight.airline} · {item.flight.flightNumber}</p>
            <p>{item.flight.from} → {item.flight.to}</p>
            <p>
              Departure: {
                new Date(item.flight.departureDatetime).toLocaleString()
              }
            </p>
            <p>
              Seat: {item.seats.join(", ") || "Not assigned"}
              {" · "}{item.status}
            </p>

            <hr />

            <h3>Current price breakdown</h3>

            {item.charges.map(charge => (
              <div className="charge-row" key={charge.chargeId}>
                <span>{charge.description}</span>
                <b>{money(charge.amount)}</b>
              </div>
            ))}

            <div className="charge-row">
              <span>Current booking total</span>
              <b>{money(item.total)}</b>
            </div>

            <p className="note">
              Booking details and charges may have changed
              since the original payment.
            </p>

            <div className="total">
              <span>Recorded payment amount</span>
              <b>{money(payment.amount)}</b>
            </div>

            <p>
              {payment.cardholderName} · {payment.cardBrand || "Card"}
              {" ending "}{payment.cardLastFour || "••••"}
            </p>

            {item.balanceDue != null && item.balanceDue !== 0 && (
              <p>
                {item.balanceDue > 0
                  ? "Outstanding balance"
                  : "Overpayment"}: {money(Math.abs(item.balanceDue))}
              </p>
            )}

            {item.refundAmount != null && (
              <p>
                Recorded cancellation refund: {money(item.refundAmount)}
              </p>
            )}

            <p className="payment-warning">
              DEMO PAYMENT ONLY · No money was charged.
            </p>
          </section>

          <button
            className="btn full"
            onClick={() => window.print()}
          >
            Print / Save Receipt as PDF
          </button>
        </>
      )}
    </main>
  );
}

function Confirmed() {
  const loc = useLocation(); const created = loc.state?.booking;
  return <main className="auth-page"><section className="auth-card center"><div className="success">✓</div><span className="eyebrow">YOU'RE ALL SET</span><h1>Booking confirmed!</h1><p className="muted">Your booking and simulated payment record have been saved to the GoldenFlights database.</p>{created && <><h2 className="confirmed-total">${Number(created.total).toFixed(2)} CAD</h2><p className="confirmation-reference">Booking reference: <b>{created.id}</b></p>{created.payment?.receiptNumber && <p className="confirmation-reference">Demo receipt: <b>{created.payment.receiptNumber}</b></p>}</>}<p className="payment-warning">DEMO PAYMENT ONLY · No money was charged.</p><Link className="btn full" to="/my-bookings">View my bookings</Link><Link className="text-btn" to="/search">Book another flight</Link></section></main>;
}

function MyBookings() {
  const { booking } = useApp(); const [editing, setEditing] = useState(null); const [changingSeat, setChangingSeat] = useState(null); const [notice, setNotice] = useState(""); const [actionError, setActionError] = useState(""); const mine = booking.bookings;
  async function cancel(id) { if (!window.confirm("Cancel this booking? This action cannot be undone.")) return; try { setActionError(""); await booking.cancel(id); } catch (error) { setActionError(error.message); } }
  return <main className="page"><div className="heading-action"><Heading eyebrow="YOUR TRAVEL JOURNAL" title="My bookings" text="View your trips, change your seat, update accessibility notes or cancel a booking." /><Link className="btn" to="/search">+ Find a flight</Link></div>{notice && <p className="notice">{notice}</p>}{actionError && <p className="error">{actionError}</p>}<AutoDeleteSetting />{booking.bookingError && <p className="error">{booking.bookingError}</p>}{booking.bookingsLoading ? <p className="muted">Loading your bookings…</p> : mine.length ? <div className="list">{mine.map((item) => <BookingCard key={item.id} booking={item} onEdit={() => setEditing(item)} onChangeSeat={() => { setNotice(""); setChangingSeat(item); }} onCancel={() => cancel(item.id)} />)}</div> : <Empty title="No bookings yet"><p>Your database bookings will appear here.</p><Link className="btn" to="/search">Find a flight</Link></Empty>}{changingSeat && <ChangeSeatModal booking={changingSeat} onClose={() => setChangingSeat(null)} onSave={async (seatId) => {
    const updated = await booking.changeSeat(changingSeat.id, seatId);
    setChangingSeat(null);
    const due = updated.balanceDue;
    setNotice(`Seat changed to ${updated.seats[0]}. New total: $${Number(updated.total).toFixed(2)} CAD.${due > 0 ? ` You now owe $${due.toFixed(2)} CAD.` : due < 0 ? ` You paid $${Math.abs(due).toFixed(2)} CAD more than the new total.` : ""}`);
  }} />}{editing && <EditBookingModal booking={editing} onClose={() => setEditing(null)} onSave={async (changes) => { try { setActionError(""); await booking.update(editing.id, changes); setEditing(null); } catch (error) { setActionError(error.message); } }} />}</main>;
}

function BookingCard({ booking: item, onEdit, onChangeSeat, onCancel, staff = false }) {
  return <article className="panel booking"><div className="booking-top"><small>BOOKING {item.id}</small><span className={`status ${item.status.toLowerCase()}`}>{item.status}{item.checkInStatus === "Checked in" ? " · Checked in" : ""}</span></div><div className="booking-route"><div><b>{item.flight.from}</b><small>{item.flight.departure}</small></div><span>✈</span><div><b>{item.flight.to}</b><small>{item.flight.arrival}</small></div></div><div className="booking-meta"><span>{item.search.date}</span><span>{item.flight.airline}</span><span>Flight: {item.flight.flightNumber}</span><span>Seat: {item.seats.length ? item.seats.join(", ") : "Not assigned"}</span><b>${Number(item.total).toFixed(2)} CAD</b></div>{staff && <div className="staff-passenger"><b>{item.passenger?.firstName} {item.passenger?.lastName}</b><span>{item.passenger?.email}</span></div>}{item.payment && <div className="payment-record"><b>Simulated payment · {item.payment.status}</b><span>{item.payment.cardholderName ? `${item.payment.cardholderName} · ` : ""}{item.payment.cardBrand || "Card"} ending {item.payment.cardLastFour || "••••"} · {item.payment.paymentMode || "MOCK"}</span>{item.payment.receiptNumber && <small>Receipt {item.payment.receiptNumber}</small>}</div>}{item.status === "Cancelled" && item.refundAmount !== null && <div className="payment-record"><b>Cancellation refund</b><span>${Number(item.refundAmount).toFixed(2)} CAD (simulated; no money moves in this demo)</span></div>}{item.accessibilityNotes && <div className="accessibility-note"><b>♿ Accessibility notes</b><p>{item.accessibilityNotes}</p></div>}{!staff && (<div className="booking-actions"><Link className="btn small outline" to={`/cancellation-policy/${item.bookingId}`}>View Cancellation Policy</Link>{item.payment?.status === "Paid" && item.payment.receiptNumber && (<Link className="btn small outline" to={`/receipt/${item.bookingId}`}>View Receipt</Link>)}</div>)}{!staff && item.status !== "Cancelled" && <div className="booking-actions"><button className="btn small outline" onClick={onChangeSeat}>Change seat</button><button className="btn small outline" onClick={onEdit}>Update accessibility notes</button><button className="btn danger small" onClick={onCancel}>Cancel booking</button></div>}</article>;
}

function EditBookingModal({ booking: item, onClose, onSave }) {
  const [notes, setNotes] = useState(item.accessibilityNotes || ""); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  async function submit() { setSaving(true); setError(""); try { await onSave({ accessibilityNotes: notes }); } catch (err) { setError(err.message); } finally { setSaving(false); } }
  return <div className="modal-backdrop" role="presentation"><section className="modal panel" role="dialog" aria-modal="true" aria-labelledby="edit-booking-title"><button className="modal-close" onClick={onClose} aria-label="Close">×</button><span className="eyebrow">BOOKING {item.id}</span><h2 id="edit-booking-title">Update booking details</h2><p className="muted">Update your accessibility or assistance notes. To change your flight, cancel this booking and make a new booking.</p><label className="field"><span>Accessibility notes</span><textarea rows="4" maxLength="1000" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Any assistance or accessibility arrangements?" /></label>{error && <p className="error">{error}</p>}<div className="modal-actions"><button className="btn outline" onClick={onClose}>Close</button><button className="btn" onClick={submit} disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></div></section></div>;
}

function AutoDeleteSetting() {
  const { auth } = useApp(); const enabled = auth.user?.autoDeleteEnabled !== false;
  const [saving, setSaving] = useState(false); const [message, setMessage] = useState("");
  async function change(next) {
    setSaving(true); setMessage("");
    try { await auth.setAutoDelete(next); setMessage(next ? "Saved: old bookings will be deleted automatically." : "Saved: your old bookings will be kept."); }
    catch (error) { setMessage(error.message); }
    finally { setSaving(false); }
  }
  return <section className="panel setting-row"><div><b>Automatic deletion of old bookings</b><p className="muted">When this is on, bookings are deleted automatically 12 months after the flight date (past or cancelled bookings). Turn it off to keep your booking history.</p>{message && <small className="muted">{message}</small>}</div><label className="switch"><input type="checkbox" checked={enabled} disabled={saving} onChange={(event) => change(event.target.checked)} /><span>{enabled ? "On" : "Off"}</span></label></section>;
}

function ChangeSeatModal({ booking: item, onClose, onSave }) {
  const [seats, setSeats] = useState([]); const [loading, setLoading] = useState(true);
  const [choice, setChoice] = useState(null); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const current = item.seats[0];
  useEffect(() => {
    let active = true;
    apiRequest(`/flights/${item.flight.id}/seats`).then((data) => { if (active) setSeats(data.seats || []); })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [item.flight.id]);
  async function submit() {
    if (!choice) return;
    setSaving(true); setError("");
    try { await onSave(choice.seatId); } catch (err) { setError(err.message); setSaving(false); }
  }
  return <div className="modal-backdrop" role="presentation"><section className="modal panel" role="dialog" aria-modal="true" aria-labelledby="change-seat-title"><button className="modal-close" onClick={onClose} aria-label="Close">×</button><span className="eyebrow">BOOKING {item.id}</span><h2 id="change-seat-title">Change your seat</h2><p className="muted">{item.flight.from} → {item.flight.to} · Current seat: {current || "not assigned"}. Seats with a fee show the extra cost; the new total is calculated when you save.</p>{loading ? <p className="muted">Loading seat map…</p> : <div className="seat-grid">{seats.map((seat) => { const isCurrent = seat.seatNumber === current; return <button type="button" key={seat.seatId} className={`seat-btn${isCurrent ? " current" : ""}${choice?.seatId === seat.seatId ? " selected" : ""}`} disabled={!seat.available || isCurrent} onClick={() => setChoice(seat)} title={`${seat.seatClass}${seat.seatFee > 0 ? ` · +$${Number(seat.seatFee).toFixed(2)}` : ""}`}>{seat.seatNumber}{seat.seatFee > 0 && <small>+${Number(seat.seatFee).toFixed(0)}</small>}</button>; })}</div>}<div className="legend"><span>⬜ Taken</span><span>🟦 Selected</span><span>🟨 Your current seat</span></div>{error && <p className="error">{error}</p>}<div className="modal-actions"><button className="btn outline" onClick={onClose}>Close</button><button className="btn" onClick={submit} disabled={!choice || saving}>{saving ? "Saving…" : choice ? `Move to ${choice.seatNumber}` : "Pick a seat"}</button></div></section></div>;
}

// REP-04 / REP-02 / REP-06: staff passenger list for one flight, with check-in and CSV download
function PassengerList() {
  const [flights, setFlights] = useState([]); const [flightId, setFlightId] = useState("");
  const [data, setData] = useState(null); const [checkIn, setCheckIn] = useState("All"); const [minorsOnly, setMinorsOnly] = useState(false);
  const [loading, setLoading] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { apiRequest("/staff/flights").then((result) => setFlights(result.flights || [])).catch((err) => setError(err.message)); }, []);
  const filterQuery = () => { const params = new URLSearchParams(); if (checkIn !== "All") params.set("checkInStatus", checkIn); if (minorsOnly) params.set("unaccompaniedMinors", "true"); return params; };
  async function load() {
    if (!flightId) { setData(null); return; }
    setLoading(true); setError("");
    try { const qs = filterQuery().toString(); setData(await apiRequest(`/staff/flights/${flightId}/passengers${qs ? `?${qs}` : ""}`)); }
    catch (err) { setError(err.message); setData(null); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [flightId, checkIn, minorsOnly]);
  async function toggleCheckIn(passenger) {
    setBusy(true); setError("");
    try { await apiRequest(`/staff/bookings/${passenger.bookingId}/check-in`, { method: "PATCH", body: { checkedIn: passenger.checkInStatus !== "Checked in" } }); await load(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function download() {
    setBusy(true); setError("");
    try { const params = filterQuery(); params.set("format", "csv"); await downloadFile(`/staff/flights/${flightId}/passengers?${params}`, "passengers.csv"); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const counts = data?.counts;
  return <main className="page"><div className="heading-action"><Heading eyebrow="GOLDENFLIGHTS OPERATIONS" title="Passenger list" text="Pick a flight to see its passengers, check them in and download the list." /><button className="btn" onClick={download} disabled={!flightId || busy}>⬇ Download CSV</button></div>
    <section className="panel staff-tools three"><label className="field"><span>Flight</span><select value={flightId} onChange={(event) => setFlightId(event.target.value)}><option value="">Select a flight…</option>{flights.map((flight) => <option key={flight.flightId} value={flight.flightId}>{flight.flightNumber} · {flight.departureCity} → {flight.arrivalCity} · {new Date(flight.departureDatetime).toLocaleDateString()}{flight.status === "Cancelled" ? " (cancelled)" : ""} · {flight.activeBookings} booked</option>)}</select></label><label className="field"><span>Check-in status</span><select value={checkIn} onChange={(event) => setCheckIn(event.target.value)}><option>All</option><option>Checked in</option><option>Not checked in</option></select></label><label className="field check"><span>Alerts</span><label className="inline-check"><input type="checkbox" checked={minorsOnly} onChange={(event) => setMinorsOnly(event.target.checked)} /> Unaccompanied minors only</label></label></section>
    {error && <p className="error">{error}</p>}
    {counts && <div className="staff-stats"><div className="panel"><span>Checked in</span><b>{counts.checkedIn} of {counts.total}</b></div><div className="panel"><span>Not checked in</span><b>{counts.notCheckedIn}</b></div><div className="panel"><span>Unaccompanied minors</span><b className={counts.unaccompaniedMinors ? "alert-text" : ""}>{counts.unaccompaniedMinors}</b></div></div>}
    {loading ? <p className="muted">Loading passengers…</p> : !flightId ? <Empty title="Select a flight"><p>Choose a flight above to see who is booked on it.</p></Empty> : data && (data.passengers.length ? <div className="table-wrap"><table className="pax-table"><thead><tr><th>Passenger ID</th><th>Name</th><th>Booking</th><th>Seat</th><th>Check-in</th><th>Alert</th><th></th></tr></thead><tbody>{data.passengers.map((p) => <tr key={p.bookingId} className={p.unaccompaniedMinor ? "flagged" : ""}><td>{p.passengerId}</td><td>{p.firstName} {p.lastName}{p.ageAtDeparture !== null && <small> · age {p.ageAtDeparture}</small>}</td><td>{p.bookingReference}</td><td>{p.seatNumber || "—"}{p.seatClass ? <small> · {p.seatClass}</small> : ""}</td><td><span className={`pill ${p.checkInStatus === "Checked in" ? "ok" : ""}`}>{p.checkInStatus}</span></td><td>{p.alert ? <span className="pill warn">⚠ {p.alert}</span> : ""}</td><td><button className="btn small outline" disabled={busy} onClick={() => toggleCheckIn(p)}>{p.checkInStatus === "Checked in" ? "Undo check-in" : "Check in"}</button></td></tr>)}</tbody></table></div> : <Empty title="No passengers found"><p>No passengers match these filters.</p></Empty>)}
  </main>;
}

function StaffDashboard() {
  const { booking } = useApp(); const [filter, setFilter] = useState("All"); const [query, setQuery] = useState(""); const [refreshing, setRefreshing] = useState(false); const all = booking.bookings;
  const visible = all.filter((item) => (filter === "All" || item.status === filter) && (`${item.id} ${item.passenger?.firstName || ""} ${item.passenger?.lastName || ""} ${item.passenger?.email || ""}`).toLowerCase().includes(query.toLowerCase()));
  const active = all.filter((item) => item.status !== "Cancelled").length;
  async function refresh() { setRefreshing(true); await booking.refreshBookings(); setRefreshing(false); }
  return <main className="page"><div className="heading-action"><Heading eyebrow="GOLDENFLIGHTS OPERATIONS" title="Staff dashboard" text="Review passenger bookings, payment records and accessibility requirements." /><button className="btn outline" onClick={refresh} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh bookings"}</button></div><div className="staff-stats"><div className="panel"><span>Total bookings</span><b>{all.length}</b></div><div className="panel"><span>Active bookings</span><b>{active}</b></div><div className="panel"><span>Cancelled</span><b>{all.length - active}</b></div></div><section className="panel staff-tools"><label className="field"><span>Search bookings</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Booking ID, passenger name or email" /></label><label className="field"><span>Booking status</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option>All</option><option>Confirmed</option><option>Changed</option><option>Cancelled</option></select></label></section>{booking.bookingError && <p className="error">{booking.bookingError}</p>}<div className="staff-results-head"><h2>Passenger bookings</h2><span>{visible.length} result(s)</span></div>{booking.bookingsLoading ? <p className="muted">Loading passenger bookings…</p> : visible.length ? <div className="list">{visible.map((item) => <BookingCard key={item.id} booking={item} staff />)}</div> : <Empty title="No matching bookings"><p>Try another search or status filter.</p></Empty>}<p className="note">Booking, payment metadata and accessibility notes are loaded from the database. Full card numbers and security codes are never stored.</p></main>;
}

// REP-05: staff flight management using the existing staff API.
const flightFields = [
  ["flightNumber", "Flight number", "text"], ["airline", "Airline", "text"],
  ["departureCity", "Departure city", "text"], ["arrivalCity", "Arrival city", "text"],
  ["departureDatetime", "Departure time (local)", "datetime-local"],
  ["arrivalDatetime", "Arrival time (local)", "datetime-local"], ["basePrice", "Base price (CAD)", "number"],
];
const seatFields = [["rows", "Seat rows"], ["columns", "Seat columns (letters)"], ["businessRows", "Business rows"], ["businessSeatFee", "Business seat fee (CAD)"], ["economySeatFee", "Economy seat fee (CAD)"]];
const blankFlight = () => ({ flightNumber: "", airline: "", departureCity: "", arrivalCity: "", departureDatetime: "", arrivalDatetime: "", basePrice: "", status: "Scheduled", rows: 20, columns: "ABCDEF", businessRows: 3, businessSeatFee: 0, economySeatFee: 0 });
function localDateTime(value) {
  const d = new Date(value);
  return `${formatLocalDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}
function ManageFlights() {
  const [flights, setFlights] = useState([]), [form, setForm] = useState(null), [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function load() {
    setLoading(true);
    try { setFlights((await apiRequest("/staff/flights")).flights || []); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  function open(flight) {
    setError(""); setNotice(""); setEditing(flight || null);
    setForm(flight ? { ...flight, departureDatetime: localDateTime(flight.departureDatetime), arrivalDatetime: localDateTime(flight.arrivalDatetime) } : blankFlight());
  }
  const change = (key, value) => setForm(prev => ({ ...prev, [key]: value }));
  async function save(event) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const body = Object.fromEntries(flightFields.map(([key]) => [key, form[key]]));
      for (const key of ["departureDatetime", "arrivalDatetime"]) body[key] = new Date(body[key]).toISOString();
      body.basePrice = Number(body.basePrice); body.status = form.status;
      if (!editing) body.seatMap = Object.fromEntries(seatFields.map(([key]) => [key, key === "columns" ? form[key] : Number(form[key])]));
      if (editing) {
        for (const key of Object.keys(body)) {
          const old = key.endsWith("Datetime") ? new Date(editing[key]).toISOString() : key === "basePrice" ? Number(editing[key]) : editing[key];
          if (body[key] === old) delete body[key];
        }
        if (!Object.keys(body).length) { setNotice("No changes to save."); return; }
      }
      await apiRequest(editing ? `/staff/flights/${editing.flightId}` : "/staff/flights", { method: editing ? "PATCH" : "POST", body });
      setNotice(editing ? "Flight updated." : "Flight added."); setForm(null); setEditing(null); await load();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <main className="page"><div className="heading-action"><Heading eyebrow="GOLDENFLIGHTS OPERATIONS" title="Manage flights" text="Add flights and update existing scheduled flights." /><button className="btn" disabled={saving} onClick={() => open(null)}>Add flight</button></div>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {form && <section className="panel"><h2>{editing ? "Modify flight" : "Add flight"}</h2><form className="form" onSubmit={save}><fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0 }}>
      <div className="staff-tools">{flightFields.map(([key, label, type]) => <Field key={key} label={label} type={type} value={form[key]} set={v => change(key, v)} {...(type === "number" ? { min: 0, max: 99999999.99, step: "0.01" } : type === "datetime-local" ? { step: 1 } : { maxLength: key === "flightNumber" ? 20 : 100 })} />)}<label className="field"><span>Status</span><select value={form.status} onChange={e => change("status", e.target.value)}><option>Scheduled</option><option>Cancelled</option></select></label></div>
      {!editing && <><h3>Seat configuration</h3><div className="staff-tools">{seatFields.map(([key, label]) => <Field key={key} label={label} type={key === "columns" ? "text" : "number"} value={form[key]} set={v => change(key, v)} {...(key === "columns" ? { maxLength: 10, pattern: "[A-Za-z]{1,10}" } : { min: 0, max: key === "rows" ? 60 : key === "businessRows" ? Number(form.rows) : 99999999.99, step: key.endsWith("Fee") ? "0.01" : 1 })} />)}</div></>}
      <div className="modal-actions"><button type="button" className="btn outline" onClick={() => { setForm(null); setEditing(null); }}>Close</button><button className="btn" type="submit">{saving ? "Saving…" : "Save flight"}</button></div></fieldset></form></section>}
    {loading ? <p className="muted">Loading flights…</p> : <div className="table-wrap"><table className="pax-table"><thead><tr><th>Flight</th><th>Route</th><th>Departure</th><th>Arrival</th><th>Price (CAD)</th><th>Status</th><th>Seats</th><th></th></tr></thead><tbody>{flights.map(f => <tr key={f.flightId}><td>{f.flightNumber} · {f.airline}</td><td>{f.departureCity} → {f.arrivalCity}</td><td>{new Date(f.departureDatetime).toLocaleString()}</td><td>{new Date(f.arrivalDatetime).toLocaleString()}</td><td>${Number(f.basePrice).toFixed(2)}</td><td>{f.status}</td><td>{f.activeBookings} booked / {f.totalSeats}</td><td><button className="btn small outline" disabled={saving || new Date(f.departureDatetime) <= new Date()} onClick={() => open(f)}>Modify</button></td></tr>)}</tbody></table>{!flights.length && <p className="muted">No flights found.</p>}</div>}
  </main>;
}

// REP-01: popularity rankings and route attribute filters.
function PopularRoutes() {
  const [options, setOptions] = useState({ airlines: [], departureCities: [], arrivalCities: [] });
  const [filters, setFilters] = useState({ groupBy: "route", airline: "", departureCity: "", arrivalCity: "", limit: "100" });
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [optionsError, setOptionsError] = useState("");
  useEffect(() => { let active = true; apiRequest("/staff/reports/routes/options").then(result => { if (active) setOptions(result); }).catch(err => { if (active) setOptionsError(err.message); }); return () => { active = false; }; }, []);
  useEffect(() => {
    let active = true; setLoading(true); setError(""); setData(null);
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ""));
    apiRequest(`/staff/reports/routes?${params}`).then(result => { if (active) setData(result); }).catch(err => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters]);
  const change = (key, value) => setFilters(prev => ({ ...prev, [key]: value }));
  return <main className="page"><Heading eyebrow="GOLDENFLIGHTS OPERATIONS" title="Popular routes" text="Rank routes, departures and destinations by non-cancelled bookings on non-cancelled flights." />
    <section className="panel staff-tools three"><label className="field"><span>Rank by</span><select value={filters.groupBy} onChange={e => change("groupBy", e.target.value)}><option value="route">Popular routes</option><option value="departure">Popular departures</option><option value="destination">Popular destinations</option></select></label>
      {[["airline", "Airline", options.airlines], ["departureCity", "Departure city", options.departureCities], ["arrivalCity", "Destination", options.arrivalCities]].map(([key, label, values]) => <label className="field" key={key}><span>{label}</span><select value={filters[key]} onChange={e => change(key, e.target.value)}><option value="">All</option>{values.map(v => <option key={v}>{v}</option>)}</select></label>)}
      <label className="field"><span>Top X results</span><select value={filters.limit} onChange={e => change("limit", e.target.value)}>{Array.from({ length: 100 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select></label></section>
    {optionsError && <p className="error">{optionsError}</p>}{error && <p className="error">{error}</p>}
    {loading ? <p className="muted">Loading routes…</p> : data && (data.results.length ? <div className="table-wrap"><table className="pax-table"><thead><tr><th>Rank</th>{data.groupBy === "route" ? <><th>Departure</th><th>Destination</th></> : <th>{data.groupBy === "departure" ? "Departure" : "Destination"}</th>}<th>Passengers</th><th>Flights</th><th>Passengers per flight</th></tr></thead><tbody>{data.results.map(r => <tr key={r.rank}><td>{r.rank}</td>{data.groupBy === "route" ? <><td>{r.departureCity}</td><td>{r.arrivalCity}</td></> : <td>{r.city}</td>}<td>{r.passengers}</td><td>{r.flights}</td><td>{r.passengersPerFlight}</td></tr>)}</tbody></table></div> : <Empty title="No routes found"><p>Try different filters.</p></Empty>)}
  </main>;
}

export default App;