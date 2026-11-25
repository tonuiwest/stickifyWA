// Drag with one finger, pinch to scale and twist to rotate with two. Pure React Native (PanResponder),
// so it needs no extra native modules. The parent owns the value: { x, y, scale, rotation(deg) }.

const React = require('react');
const { useRef } = React;
const { View, PanResponder } = require('react-native');

function dist(t) { const dx = t[0].pageX - t[1].pageX, dy = t[0].pageY - t[1].pageY; return Math.sqrt(dx * dx + dy * dy); }
function angle(t) { return Math.atan2(t[1].pageY - t[0].pageY, t[1].pageX - t[0].pageX) * 180 / Math.PI; }

const IDENTITY = { x: 0, y: 0, scale: 1, rotation: 0 };

function Transformable(props) {
  const value = props.value || IDENTITY;
  const latest = useRef(value); latest.current = value;
  const cb = useRef(props); cb.current = props;
  const start = useRef(null);

  const responder = useRef(PanResponder.create({
    onStartShouldSetPanResponder: function() { return true; },
    onMoveShouldSetPanResponder: function() { return true; },
    // Keep the gesture even when the parent ScrollView wants it.
    onPanResponderTerminationRequest: function() { return false; },
    onPanResponderGrant: function() {
      start.current = { v: Object.assign({}, latest.current), d: 0, a: 0, two: false };
      if (cb.current.onGestureStart) cb.current.onGestureStart();
      if (cb.current.onSelect) cb.current.onSelect();
    },
    onPanResponderMove: function(e, g) {
      const s = start.current; if (!s) return;
      const touches = e.nativeEvent.touches;
      if (touches.length >= 2) {
        if (!s.two) { // second finger just landed: rebase so nothing jumps
          s.two = true; s.d = dist(touches); s.a = angle(touches); s.v = Object.assign({}, latest.current); s.dx0 = g.dx; s.dy0 = g.dy;
        }
        const scale = Math.min(6, Math.max(0.15, s.v.scale * (dist(touches) / (s.d || 1))));
        const rotation = s.v.rotation + (angle(touches) - s.a);
        cb.current.onChange({ x: s.v.x + (g.dx - s.dx0), y: s.v.y + (g.dy - s.dy0), scale: scale, rotation: rotation });
      } else if (!s.two) {
        cb.current.onChange({ x: s.v.x + g.dx, y: s.v.y + g.dy, scale: s.v.scale, rotation: s.v.rotation });
      }
    },
    onPanResponderRelease: function() { start.current = null; if (cb.current.onGestureEnd) cb.current.onGestureEnd(); },
    onPanResponderTerminate: function() { start.current = null; if (cb.current.onGestureEnd) cb.current.onGestureEnd(); }
  })).current;

  return React.createElement(View, Object.assign({}, responder.panHandlers, {
    pointerEvents: props.disabled ? 'none' : 'auto',
    style: [props.style, { position: 'absolute', transform: [{ translateX: value.x }, { translateY: value.y }, { rotate: value.rotation + 'deg' }, { scale: value.scale }] }]
  }), props.children);
}

module.exports = { Transformable: Transformable, IDENTITY: IDENTITY };
