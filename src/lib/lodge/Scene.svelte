<script lang="ts">
	/**
	 * The lodge, drawn with SYNTHETIC FIXTURES (boxes and spheres), because no robot GLB is on disk.
	 * Geometry and materials are shared. Crowd seats are two InstancedMeshes (bodies, heads) with per-instance
	 * eye colour for blinking; active seats are small groups so heads bob and eyes blink on their own clocks.
	 * Never reparents an object across seats: each seat owns its slot for the component's lifetime.
	 */
	import { useTask, useThrelte } from '@threlte/core';
	import { onDestroy } from 'svelte';
	import * as THREE from 'three';
	import { activeSet, createFrameStats, seatLayout } from './metrics.js';
	import type { LodgeGift, LodgeMetrics, LodgeMode, LodgeSeat } from './types.js';

	let {
		seats,
		gifts,
		mode = 'mixed',
		selected = null,
		reducedMotion = false,
		onSelect,
		onMetrics
	}: { seats: LodgeSeat[]; gifts: LodgeGift[]; mode?: LodgeMode; selected?: string | null; reducedMotion?: boolean; onSelect?: (id: string) => void; onMetrics?: (m: LodgeMetrics) => void } = $props();

	const { scene, camera, renderer, dom, size, invalidate } = useThrelte();
	const t0 = performance.now();
	let startupMs: number | null = null;
	const stats = createFrameStats(240);

	// Shared immutable geometry and materials.
	const bodyGeo = new THREE.CapsuleGeometry(0.28, 0.5, 4, 10);
	const headGeo = new THREE.BoxGeometry(0.42, 0.34, 0.4);
	const eyeGeo = new THREE.BoxGeometry(0.08, 0.06, 0.02);
	const giftGeo = new THREE.BoxGeometry(0.34, 0.26, 0.34);
	const ringGeo = new THREE.RingGeometry(0.42, 0.52, 32);
	const palette = ['#6aa8ff', '#ff9f6a', '#8ce0a1', '#f2d26a', '#c89bff', '#7fd6e0', '#ff8aa8', '#b7c7d6', '#a3d977'];
	const bodyMats = palette.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.1 }));
	const headMat = new THREE.MeshStandardMaterial({ color: '#e9eef5', roughness: 0.5 });
	const eyeMat = new THREE.MeshBasicMaterial({ color: '#1b1b1b' });
	const giftMat = new THREE.MeshStandardMaterial({ roughness: 0.7 }); // one instanced mesh; state shown by instance colour
	const ringMine = new THREE.MeshBasicMaterial({ color: '#1f3b2d', side: THREE.DoubleSide });
	const ringActing = new THREE.MeshBasicMaterial({ color: '#b8382e', side: THREE.DoubleSide });
	const ringSelected = new THREE.MeshBasicMaterial({ color: '#f2d26a', side: THREE.DoubleSide });
	const crowdBodyMat = new THREE.MeshStandardMaterial({ roughness: 0.7 }); // colour per instance
	const crowdHeadMat = new THREE.MeshStandardMaterial({ roughness: 0.6 }); // instance colour doubles as the blink

	const root = new THREE.Group();
	const lights = [new THREE.HemisphereLight('#fff6e8', '#2b3a2f', 1.1), new THREE.DirectionalLight('#ffffff', 1.6)];
	lights[1].position.set(4, 8, 6);
	root.add(...lights);
	const table = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 0.3, 24), new THREE.MeshStandardMaterial({ color: '#7a5230', roughness: 0.9 }));
	table.position.y = 0.45;
	root.add(table);
	const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshStandardMaterial({ color: '#2d4a3a', roughness: 1 }));
	floor.rotation.x = -Math.PI / 2;
	root.add(floor);
	scene.add(root);

	// Per-seat slots created once per seat id; a slot is never moved to another seat.
	type Slot = { id: string; group: THREE.Group; head: THREE.Mesh; eyes: THREE.Mesh[]; ring: THREE.Mesh; hit: THREE.Mesh; phase: number; blinkAt: number; blinkUntil: number; crowdIndex: number };
	const slots = new Map<string, Slot>();
	let crowdBodies = new THREE.InstancedMesh(bodyGeo, crowdBodyMat, 64);
	let crowdHeads = new THREE.InstancedMesh(headGeo, crowdHeadMat, 64);
	crowdBodies.count = 0;
	crowdHeads.count = 0;
	root.add(crowdBodies, crowdHeads);
	const giftMesh = new THREE.InstancedMesh(giftGeo, giftMat, 64);
	giftMesh.count = 0;
	root.add(giftMesh);
	type GiftSlot = { index: number; pos: THREE.Vector3; target: THREE.Vector3 | null; colour: string };
	const giftSlots = new Map<string, GiftSlot>();
	const m4 = new THREE.Matrix4();
	const q = new THREE.Quaternion();
	const v = new THREE.Vector3();
	const one = new THREE.Vector3(1, 1, 1);
	const color = new THREE.Color();

	function slotFor(s: LodgeSeat, i: number): Slot {
		let slot = slots.get(s.id);
		if (slot) return slot;
		const group = new THREE.Group();
		const body = new THREE.Mesh(bodyGeo, bodyMats[i % bodyMats.length]);
		body.position.y = 0.55;
		const head = new THREE.Mesh(headGeo, headMat);
		head.position.y = 1.1;
		const eyes = [-0.1, 0.1].map((x) => {
			const e = new THREE.Mesh(eyeGeo, eyeMat);
			e.position.set(x, 0.03, 0.21);
			head.add(e);
			return e;
		});
		const ring = new THREE.Mesh(ringGeo, ringMine);
		ring.rotation.x = -Math.PI / 2;
		ring.position.y = 0.02;
		ring.visible = false;
		const hit = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.6, 0.9), new THREE.MeshBasicMaterial({ visible: false }));
		hit.position.y = 0.8;
		hit.userData.seat = s.id;
		group.add(body, head, ring, hit);
		root.add(group);
		slot = { id: s.id, group, head, eyes, ring, hit, phase: Math.random() * Math.PI * 2, blinkAt: 1 + Math.random() * 4, blinkUntil: 0, crowdIndex: -1 };
		slots.set(s.id, slot);
		return slot;
	}

	let layout = $derived(seatLayout(seats.length));
	let active = $derived.by(() => {
		const nearest = seats.map((s, i) => ({ id: s.id, z: layout[i]?.z ?? 0 })).sort((a, b) => b.z - a.z).slice(0, 6).map((x) => x.id);
		return activeSet(mode, seats, selected, nearest);
	});

	// Rebuild placement when seats, mode or selection change. Instances are rewritten in place; groups toggle visibility.
	$effect(() => {
		const ids = new Set(seats.map((s) => s.id));
		for (const [id, slot] of slots) if (!ids.has(id)) { root.remove(slot.group); slots.delete(id); }
		let ci = 0;
		seats.forEach((s, i) => {
			const slot = slotFor(s, i);
			const p = layout[i];
			slot.group.position.set(p.x, 0, p.z);
			slot.group.rotation.y = p.yaw;
			const isActive = active.has(s.id);
			slot.group.visible = isActive;
			slot.ring.visible = isActive && (s.mine || s.acting || s.id === selected);
			slot.ring.material = s.acting ? ringActing : s.id === selected ? ringSelected : ringMine;
			slot.group.children[0].visible = s.connected; // disconnected: body hidden, head stays as a marker
			if (!isActive) {
				slot.crowdIndex = ci;
				q.setFromEuler(new THREE.Euler(0, p.yaw, 0));
				m4.compose(v.set(p.x, 0.55, p.z), q, one);
				crowdBodies.setMatrixAt(ci, m4);
				crowdBodies.setColorAt(ci, color.set(palette[i % palette.length]));
				m4.compose(v.set(p.x, 1.1, p.z), q, one);
				crowdHeads.setMatrixAt(ci, m4);
				crowdHeads.setColorAt(ci, color.set('#e9eef5'));
				ci++;
			} else slot.crowdIndex = -1;
		});
		crowdBodies.count = ci;
		crowdHeads.count = ci;
		crowdBodies.instanceMatrix.needsUpdate = true;
		crowdHeads.instanceMatrix.needsUpdate = true;
		if (crowdBodies.instanceColor) crowdBodies.instanceColor.needsUpdate = true;
		if (crowdHeads.instanceColor) crowdHeads.instanceColor.needsUpdate = true;
		invalidate();
	});

	// Gifts: one InstancedMesh. Unheld gifts sit on the table; held ones glide to their holder. Colour = state.
	$effect(() => {
		const ids = new Set(gifts.map((g) => g.id));
		for (const id of giftSlots.keys()) if (!ids.has(id)) giftSlots.delete(id);
		gifts.forEach((g, i) => {
			let slot = giftSlots.get(g.id);
			if (!slot) {
				const a = (i / Math.max(1, gifts.length)) * Math.PI * 2;
				const r = gifts.length > 12 ? 1.2 : 0.9;
				slot = { index: i, pos: new THREE.Vector3(Math.cos(a) * r, 0.75, Math.sin(a) * r), target: null, colour: '#b8382e' };
				giftSlots.set(g.id, slot);
			}
			slot.index = i;
			slot.colour = g.locked ? '#7a7a7a' : g.opened ? '#f6efe2' : '#b8382e';
			const holderIdx = g.holder ? seats.findIndex((s) => s.id === g.holder) : -1;
			if (holderIdx >= 0) {
				const p = layout[holderIdx];
				const k = 1 - 0.55 / Math.max(0.001, Math.hypot(p.x, p.z));
				slot.target = new THREE.Vector3(p.x * k, 0.95, p.z * k);
			} else slot.target = null;
		});
		giftMesh.count = Math.min(64, gifts.length);
		for (const slot of giftSlots.values()) giftMesh.setColorAt(slot.index, color.set(slot.colour));
		if (giftMesh.instanceColor) giftMesh.instanceColor.needsUpdate = true;
		invalidate();
	});

	// Picking: tap a robot to select its seat.
	function onPointerDown(e: PointerEvent) {
		const el = renderer.domElement;
		const r = el.getBoundingClientRect();
		const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
		const ray = new THREE.Raycaster();
		ray.setFromCamera(ndc, camera.current);
		const hits = ray.intersectObjects([...slots.values()].filter((s) => s.group.visible).map((s) => s.hit), false);
		if (hits[0]) onSelect?.(hits[0].object.userData.seat as string);
		else {
			// crowd instances
			const h = ray.intersectObject(crowdBodies, false)[0];
			if (h?.instanceId !== undefined) {
				const slot = [...slots.values()].find((s) => s.crowdIndex === h.instanceId);
				if (slot) onSelect?.(slot.id);
			}
		}
	}
	$effect(() => {
		const el = renderer.domElement;
		el.addEventListener('pointerdown', onPointerDown);
		return () => el.removeEventListener('pointerdown', onPointerDown);
	});

	// Camera: pull back as the circle grows.
	$effect(() => {
		const r = Math.max(3, seats.length * 0.18);
		const cam = camera.current as THREE.PerspectiveCamera;
		cam.position.set(0, r * 0.75 + 1.4, r * 1.45 + 1.6);
		cam.lookAt(0, 0.5, 0);
		invalidate();
	});

	let elapsed = 0;
	let frames = 0;
	useTask((delta) => {
		const ms = delta * 1000;
		if (frames > 0) stats.push(ms); // the first delta includes setup
		frames++;
		if (startupMs === null) startupMs = performance.now() - t0;
		elapsed += delta;
		const dt = reducedMotion ? 0 : delta;
		// Active seats: bob and blink on independent clocks.
		for (const slot of slots.values()) {
			if (!slot.group.visible) continue;
			if (dt) slot.head.position.y = 1.1 + Math.sin(elapsed * 1.7 + slot.phase) * 0.02;
			if (elapsed > slot.blinkAt) { slot.blinkUntil = elapsed + 0.12; slot.blinkAt = elapsed + 2 + Math.random() * 4; }
			const closed = elapsed < slot.blinkUntil;
			for (const e of slot.eyes) e.scale.y = closed ? 0.1 : 1;
			if (slot.ring.visible && slot.ring.material === ringActing) slot.ring.scale.setScalar(1 + Math.sin(elapsed * 4) * 0.08);
		}
		// Crowd: blink by darkening the head colour for one instance at a time, staggered by index.
		if (crowdHeads.count && crowdHeads.instanceColor) {
			const blinkIdx = Math.floor(elapsed * 3) % crowdHeads.count;
			for (let i = 0; i < crowdHeads.count; i++) crowdHeads.setColorAt(i, color.set(i === blinkIdx && (elapsed * 3) % 1 < 0.3 ? '#9aa4b0' : '#e9eef5'));
			crowdHeads.instanceColor.needsUpdate = true;
		}
		// Gifts glide to their holder (one matrix write per gift, one draw call in total).
		for (const slot of giftSlots.values()) {
			if (slot.target) slot.pos.lerp(slot.target, reducedMotion ? 1 : Math.min(1, delta * 4));
			m4.compose(slot.pos, q.identity(), one);
			giftMesh.setMatrixAt(slot.index, m4);
		}
		giftMesh.instanceMatrix.needsUpdate = true;
		if (frames % 30 === 0 && onMetrics) {
			const qn = stats.quantiles();
			const s = size.current;
			onMetrics({
				frames,
				drawCalls: renderer.info.render.calls,
				triangles: renderer.info.render.triangles,
				medianMs: Math.round(qn.median * 100) / 100,
				p95Ms: Math.round(qn.p95 * 100) / 100,
				startupMs: startupMs === null ? null : Math.round(startupMs),
				geometries: renderer.info.memory.geometries,
				textures: renderer.info.memory.textures,
				programs: renderer.info.programs?.length ?? 0,
				activeBodies: [...slots.values()].filter((x) => x.group.visible).length,
				crowdBodies: crowdBodies.count,
				dpr: renderer.getPixelRatio(),
				viewport: `${Math.round(s.width)}×${Math.round(s.height)}`,
				fixtures: 'synthetic',
				reducedMotion
			});
		}
		invalidate();
	});

	// Element and DOM housekeeping: keep the canvas focusable for keyboard users (selection also works from the roster).
	$effect(() => {
		dom.setAttribute('aria-hidden', 'true');
	});

	onDestroy(() => {
		scene.remove(root);
		for (const g of [bodyGeo, headGeo, eyeGeo, giftGeo, ringGeo, table.geometry, floor.geometry]) g.dispose();
		for (const slot of slots.values()) (slot.hit.geometry as THREE.BufferGeometry).dispose(), (slot.hit.material as THREE.Material).dispose();
		for (const m of [...bodyMats, headMat, eyeMat, giftMat, ringMine, ringActing, ringSelected, crowdBodyMat, crowdHeadMat, table.material as THREE.Material, floor.material as THREE.Material]) m.dispose();
		crowdBodies.dispose();
		crowdHeads.dispose();
		giftMesh.dispose();
	});
</script>
