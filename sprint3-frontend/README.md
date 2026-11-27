# GoldenFlights Frontend

## Overview

The GoldenFlights frontend is a React application built with Vite. It provides the user interface for searching and booking flights, managing bookings, and accessing staff features.

## Main Features

- **User login:** Passengers and staff sign in through the application.
- **Role-based access:** The interface displays the appropriate features based on the role returned by the backend.
- **Flight booking:** Users can go through the flight-booking process and enter passenger details.
- **Accessibility information:** Passengers can provide accessibility-related notes as part of their booking.
- **Mock checkout:** A simulated payment step is provided for testing. It does not process a real payment.
- **Booking management:** Passengers can view their bookings, **change their seat** (the price is recalculated), update accessibility notes, switch the **automatic cleanup of old bookings** on or off, and cancel a booking.
- **Staff dashboard:** Staff members can review passenger bookings.
- **Passenger list (staff):** Pick a flight to see its passengers by passenger ID, check passengers in (with a checked-in count), filter by check-in status or unaccompanied minors, and **download the list as a CSV file**.

## Technology

- React
- Vite
- JavaScript
- CSS
- Backend communication through HTTP API requests

## Running the Frontend

1. Open a terminal.
2. Navigate to the frontend directory:

   ```bash
   cd sprint3-frontend
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Start the development server:

   ```bash
   npm run dev
   ```

5. Open the local URL printed by Vite in the terminal (usually `http://localhost:5173`).

## Backend Requirement

The backend API must also be running for login, booking, and staff features to work. Start it separately from the `sprint3-backend` directory using `npm run dev`. Vite forwards `/api` requests to `http://localhost:3000`.

## Notes

- The mock checkout is for development/testing only.
- Booking and user data are handled by the backend and stored in the connected database.

## Testing the declined-payment flow

On the payment step, enter a fictional card number that **ends in 0002** (for example `4000 0000 0000 0002`). The booking is refused with a "Payment declined" message and the seat is released. Any other card number succeeds.
