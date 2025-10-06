import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

export default function CentralOrb() {
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 5000,
        useNativeDriver: true,
      })
    ).start();
  }, []);

  const spin = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <View style={styles.center}>
      <Animated.View style={[styles.orb, { transform: [{ rotate: spin }] }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    position: 'absolute',
    top: '35%',
    left: '50%',
    transform: [{ translateX: -75 }],
    zIndex: 2,
  },
  orb: {
    width: 150,
    height: 150,
    borderRadius: 75,
    borderColor: '#00FFFF',
    borderWidth: 3,
    backgroundColor: 'rgba(0,255,255,0.05)',
    shadowColor: '#00FFFF',
    shadowOpacity: 0.8,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 0 },
  },
});
