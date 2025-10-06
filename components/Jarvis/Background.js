import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';

export default function Background() {
  return (
    <LinearGradient
      colors={['#000000', '#001f3f', '#000033']}
      style={StyleSheet.absoluteFill}
      start={{ x: 0.2, y: 0 }}
      end={{ x: 1, y: 1 }}
    />
  );
}
