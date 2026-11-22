/* Keep the double-precision kick–drift–kick equations in sync with gas.ts.
   The caller supplies replacements in particle order to preserve the simulation's RNG stream. */
typedef double xy __attribute__((vector_size(16)));

static xy load_pair(const double *address) {
    xy pair;
    __builtin_memcpy(&pair, address, sizeof(pair));
    return pair;
}

static void store_pair(double *address, xy pair) {
    __builtin_memcpy(address, &pair, sizeof(pair));
}

static double radius_of(xy position) {
    return __builtin_sqrt(position[0] * position[0] + position[1] * position[1]);
}

static double gravity_at(double radius, double mass, double horizon) {
    double distance = __builtin_wasm_max_f64(horizon * 1.85, radius - horizon);
    return -mass / (__builtin_wasm_max_f64(radius, horizon) * (distance * distance));
}

static xy acceleration(xy position, double gravity, xy companion,
                       double companion_normal_squared, double companion_mass, xy own_tide) {
    xy delta = companion - position;
    double d2 = __builtin_wasm_max_f64(1e-6, delta[0] * delta[0] + delta[1] * delta[1] + companion_normal_squared);
    double tide = companion_mass / (d2 * __builtin_sqrt(d2));
    return position * gravity + delta * tide - own_tide;
}

int advance(double *matter, double *radii, double *central_gravity, int *reinjected,
            int count, int tidal, double step, double inner, double outer, double horizon, double mass,
            double companion_x, double companion_y, double companion_normal_squared, double companion_mass,
            double own_tide_x, double own_tide_y, double *census) {
    double closest = __builtin_inf();
    double furthest = 0;
    int out = 0;
    xy companion = { companion_x, companion_y };
    xy own_tide = { own_tide_x, own_tide_y };
    for (int particle = 0; particle < count; particle++) {
        double *parcel = matter + 4 * particle;
        xy position = load_pair(parcel);
        xy force = acceleration(position, central_gravity[particle], companion,
                                companion_normal_squared, companion_mass, own_tide);
        xy velocity = load_pair(parcel + 2) + force * step * 0.5;
        position += velocity * step;
        double radius = radius_of(position);
        if (radius < inner || radius > outer * 1.13) {
            reinjected[out++] = particle * 4;
            continue;
        }
        closest = __builtin_wasm_min_f64(closest, radius);
        furthest = __builtin_wasm_max_f64(furthest, radius);
        radii[particle] = radius;
        double gravity = gravity_at(radius, mass, horizon);
        central_gravity[particle] = gravity;
        force = acceleration(position, gravity, companion, companion_normal_squared, companion_mass, own_tide);
        velocity += force * step * 0.5;
        if (tidal) {
            double radial_correction = (.24 - .018) * step
                * (position[0] * velocity[0] + position[1] * velocity[1]) / (radius * radius);
            velocity = velocity * (1 - .018 * step) - position * radial_correction;
        } else {
            velocity *= 1 - step * .063;
        }
        store_pair(parcel, position);
        store_pair(parcel + 2, velocity);
    }
    census[0] = closest;
    census[1] = furthest;
    return out;
}
