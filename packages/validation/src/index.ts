// Runtime validation shared by API (server is authoritative) and clients.
import { z } from 'zod';

export const latLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const vehicleSchema = z.enum(['motorcycle', 'car']);

export const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80),
});

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

export const savedPlaceSchema = z.object({
  name: z.string().min(1).max(160),
  address: z.string().max(300).optional(),
  location: latLngSchema,
  category: z.string().max(60).optional(),
});

export const reportSchema = z.object({
  category: z.enum(['accident', 'flood', 'landslide', 'pothole', 'construction',
    'closure', 'damaged_sign', 'map_error', 'hazard']),
  location: latLngSchema,
  description: z.string().max(500).optional(),
  photoUrl: z.string().url().max(1000).optional(),
});

export const routeRequestSchema = z.object({
  origin: latLngSchema,
  destination: latLngSchema,
  waypoints: z.array(latLngSchema).max(8).default([]),
  vehicle: vehicleSchema,
  avoidTolls: z.boolean().default(false),
  avoidFerries: z.boolean().default(false),
  alternatives: z.boolean().default(true),
});

export const profileSchema = z.object({
  displayName: z.string().min(1).max(80),
});

export const tripSchema = z.object({
  name: z.string().min(1).max(160),
  vehicle: vehicleSchema.default('motorcycle'),
  distanceMeters: z.number().nonnegative().max(5_000_000).optional(),
  durationSeconds: z.number().nonnegative().max(10_000_000).optional(),
  notes: z.string().max(1000).optional(),
  // Route geometry as [lng, lat] pairs; capped to keep payloads sane.
  geometry: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
    .max(20000).optional(),
});
