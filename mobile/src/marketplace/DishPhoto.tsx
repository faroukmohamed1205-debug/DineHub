import { useState } from 'react';
import { Image, Text, View, StyleSheet } from 'react-native';
import { apiOrigin } from '../api';
import { assetUrl } from './asset-url';
import { dishImage, illustration } from './dish-image';

export function DishPhoto({ item, en, radius }: {
  item: {name: string; imageUrl?: string | null}; en: boolean; radius: number;
}) {
  const photo = dishImage(item.name, item.imageUrl);
  const [failed, fail] = useState<string[]>([]);
  const [loaded, show] = useState('');
  const uri = [photo.uri, item.imageUrl].map(path => path && assetUrl(path, apiOrigin))
    .find(path => path && !failed.includes(path));
  const art = illustration(item.name);
  const visible = !!uri && loaded === uri;
  return <View style={{width:'100%', aspectRatio:1.84, borderRadius:radius, overflow:'hidden', backgroundColor:'#163d36'}}>
    {!visible && (failed.includes(art)
      ? <Text accessibilityLabel={item.name} style={{fontSize:44, alignSelf:'center', marginVertical:'auto'}}>🍽️</Text>
      : <Image source={{uri:art}} accessibilityLabel={item.name} resizeMode="cover"
          style={StyleSheet.absoluteFill} onError={() => fail(old => [...old, art])} />)}
    {uri && <Image key={uri} accessibilityLabel={item.name} source={{uri}} resizeMode="cover"
      style={[StyleSheet.absoluteFill, {opacity:visible ? 1 : 0}]} onLoad={() => show(uri)}
      onError={() => fail(old => [...old, uri])} />}
    {(!visible || (photo.sample && photo.uri === uri)) &&
      <Text style={{position:'absolute', bottom:10, end:10, color:'white', backgroundColor:'rgba(0,0,0,0.74)',
        paddingHorizontal:10, paddingVertical:4, borderRadius:12, fontSize:12}}>
        {en ? 'Illustrative photo' : 'صورة توضيحية'}
      </Text>}
  </View>;
}
